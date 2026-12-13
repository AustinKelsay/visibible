import { NextResponse } from "next/server";
import { validateSessionWithIp, withSessionRefreshCookie } from "@/lib/session";
import { getConvexClient, getConvexServerSecret } from "@/lib/convex-client";
import { validateOrigin, invalidOriginResponse } from "@/lib/origin";
import { validateCsrfToken, CSRF_COOKIE_NAME } from "@/lib/csrf";
import { readJsonBodyWithLimit, PayloadTooLargeError, InvalidJsonError } from "@/lib/request-body";
import { api } from "../../../../convex/_generated/api";
import { createHmac, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";

function passwordMatches(password: string, expected: string, secret: string) {
  const digest = (text: string) => createHmac("sha256", secret).update(text).digest();
  return timingSafeEqual(digest(password), digest(expected));
}
const ADMIN_LOGIN_MAX_BODY_SIZE = 10_000;

export async function POST(request: Request): Promise<NextResponse> {
  // SECURITY: Validate request origin
  if (!validateOrigin(request)) return invalidOriginResponse() as NextResponse;
  // SECURITY: Validate CSRF token
  const cookieStore = await cookies();
  const csrfCookie = cookieStore.get(CSRF_COOKIE_NAME)?.value;
  if (!validateCsrfToken(request, csrfCookie)) {
    return NextResponse.json({ error: "Invalid request", message: "CSRF validation failed" }, { status: 403 });
  }
  const convex = getConvexClient();
  if (!convex) return NextResponse.json({ error: "Service unavailable" }, { status: 503 });
  let rateLimitServerSecret: string;
  try {
    rateLimitServerSecret = getConvexServerSecret();
  } catch {
    console.error("[Admin Login API] CONVEX_SERVER_SECRET not configured");
    return NextResponse.json({ error: "Service unavailable" }, { status: 503 });
  }
  const sessionValidation = await validateSessionWithIp(request);
  if (!sessionValidation.valid || !sessionValidation.sid || !sessionValidation.currentIpHash) {
    return NextResponse.json({ error: "Session required" }, { status: 401 });
  }
  const sid = sessionValidation.sid;
  const withSessionRefresh = (response: Response) =>
    withSessionRefreshCookie(response, sessionValidation.refreshedToken) as NextResponse;
  // SECURITY: Get IP hash for brute force protection
  const ipHash = sessionValidation.currentIpHash;
  // SECURITY: Check if IP is locked out due to too many failed attempts
  const attempts = { ipHash, serverSecret: rateLimitServerSecret };
  const loginAllowedResult = await convex.query(api.rateLimit.checkAdminLoginAllowed, attempts);
  if (!loginAllowedResult.allowed) {
    const retryAfter = loginAllowedResult.lockedUntil ? Math.ceil((loginAllowedResult.lockedUntil - Date.now()) / 1000) : 3600;
    return withSessionRefresh(NextResponse.json(
      { error: "Too many failed attempts", message: "Account temporarily locked. Please try again later.", retryAfter },
      { status: 429, headers: { "Retry-After": String(retryAfter) } }
    ));
  }
  let password: string;
  try {
    const body = await readJsonBodyWithLimit<unknown>(request, ADMIN_LOGIN_MAX_BODY_SIZE);
    const maybePassword = typeof body === "object" && body !== null ? (body as { password?: unknown }).password : undefined;
    if (!maybePassword || typeof maybePassword !== "string") {
      return withSessionRefresh(NextResponse.json({ error: "Password required" }, { status: 400 }));
    }
    password = maybePassword;
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return withSessionRefresh(NextResponse.json(
        { error: "Payload too large", message: `Request body exceeds maximum size of ${error.maxSize} bytes.`, maxSize: error.maxSize },
        { status: 413 }
      ));
    }
    if (error instanceof InvalidJsonError) {
      return withSessionRefresh(NextResponse.json({ error: "Invalid JSON body" }, { status: 400 }));
    }
    return withSessionRefresh(NextResponse.json({ error: "Failed to read request body" }, { status: 400 }));
  }
  try {
    const { ADMIN_PASSWORD: expected, ADMIN_PASSWORD_SECRET: secret } = process.env;
    if (!expected || !secret || !passwordMatches(password, expected, secret)) {
      // Missing configuration counts as a failed attempt too.
      const { locked } = await convex.mutation(api.rateLimit.recordFailedAdminLogin, attempts);
      if (expected && secret && locked) {
        return withSessionRefresh(NextResponse.json(
          { error: "Too many failed attempts", message: "Account temporarily locked. Please try again later." },
          { status: 429 }
        ));
      }
      return withSessionRefresh(NextResponse.json({ error: "Invalid credentials" }, { status: 401 }));
    }
    // SECURITY: Clear failed attempts on successful login
    await convex.mutation(api.rateLimit.clearAdminLoginAttempts, attempts);
    await convex.action(api.sessions.upgradeToAdmin, { sid, serverSecret: secret });
    return withSessionRefresh(NextResponse.json({ success: true }));
  } catch (error) {
    console.error("Admin login error:", error);
    return withSessionRefresh(NextResponse.json({ error: "Failed to authenticate" }, { status: 500 }));
  }
}
