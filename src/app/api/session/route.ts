import { NextResponse } from "next/server";
import { api } from "../../../../convex/_generated/api";
import { getConvexClient, getConvexServerSecret } from "@/lib/convex-client";
import {
  generateSessionId, createSessionToken, getClearedSessionCookieOptions, getSessionCookieOptions, hashIp,
  getClientIp, validateSessionWithIp, type SessionInvalidReason,
} from "@/lib/session";
import { validateOrigin, invalidOriginResponse } from "@/lib/origin";
import { generateCsrfToken, getCsrfCookieOptions } from "@/lib/csrf";
import { checkIpRateLimit, rateLimitedResponse } from "@/lib/route-rate-limit";

interface SessionResponse {
  sid: string | null; tier: "paid" | "admin"; credits: number; status?: "missing" | "invalid";
  invalidReason?: Exclude<SessionInvalidReason, "missing"> | "not_found";
}

function sessionResponse(session: { sid: string; tier: string; credits: number }, token?: string) {
  const { sid, credits } = session;
  const response = NextResponse.json({ sid, tier: session.tier as SessionResponse["tier"], credits });
  if (token) response.cookies.set(getSessionCookieOptions(token));
  response.cookies.set(getCsrfCookieOptions(generateCsrfToken()));
  return response;
}

function missingSession(reason?: SessionResponse["invalidReason"] | "missing") {
  const missing = reason === "missing";
  const response = NextResponse.json<SessionResponse>({
    sid: null, tier: "paid", credits: 0, status: missing ? "missing" : "invalid",
    ...(!missing && reason ? { invalidReason: reason } : {}),
  });
  response.cookies.set(getCsrfCookieOptions(generateCsrfToken()));
  if (!missing && reason) response.cookies.set(getClearedSessionCookieOptions());
  return response;
}

/** GET /api/session Returns the current session state. SECURITY: Validates idle/absolute session timeouts and IP binding. */
export async function GET(request: Request): Promise<NextResponse<SessionResponse>> {
  const response = await handleSessionGet(request);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

async function handleSessionGet(request: Request): Promise<NextResponse<SessionResponse>> {
  const limit = await checkIpRateLimit(request, "session-read");
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfter) as NextResponse<SessionResponse>;
  const convex = getConvexClient();
  if (!convex) return NextResponse.json({ sid: null, tier: "paid", credits: 0 });
  const validation = await validateSessionWithIp(request);
  if (!validation.valid || !validation.sid) return missingSession(validation.invalidReason);
  const sid = validation.sid;
  let serverSecret: string;
  try {
    serverSecret = getConvexServerSecret();
  } catch {
    console.error("[Session API] CONVEX_SERVER_SECRET not configured");
    return NextResponse.json({ sid: null, tier: "paid" as const, credits: 0 }, { status: 503 });
  }
  const session = await convex.query(api.sessions.getSession, { sid, serverSecret });
  if (!session) return missingSession("not_found");
  // Last-seen telemetry is best effort and must not delay the session response.
  if (serverSecret) void convex.mutation(api.sessions.updateLastSeen, { sid, serverSecret }).catch(() => undefined);
  return sessionResponse(session, validation.refreshedToken);
}

export async function POST(request: Request): Promise<NextResponse<SessionResponse>> {
  // SECURITY: Validate request origin
  if (!validateOrigin(request)) return invalidOriginResponse() as NextResponse<SessionResponse>;
  const convex = getConvexClient();
  if (!convex) return NextResponse.json({ sid: null, tier: "paid" as const, credits: 0 }, { status: 503 });
  let serverSecret: string;
  try {
    serverSecret = getConvexServerSecret();
  } catch {
    console.error("[Session API] CONVEX_SERVER_SECRET not configured");
    return NextResponse.json({ sid: null, tier: "paid" as const, credits: 0 }, { status: 503 });
  }
  // SECURITY: Rate limit session creation by IP to prevent abuse
  const clientIp = getClientIp(request);
  const ipHash = await hashIp(clientIp);
  const rateLimitResult = await convex.mutation(api.rateLimit.checkRateLimit, {
    identifier: ipHash, endpoint: "session", serverSecret,
  });
  if (!rateLimitResult.allowed) {
    return NextResponse.json(
      {
        sid: null, tier: "paid" as const, credits: 0, error: "Too many session creation requests",
      } as SessionResponse & { error: string },
      { status: 429, headers: { "Retry-After": String(rateLimitResult.retryAfter || 60) } });
  }
  const existingValidation = await validateSessionWithIp(request);
  if (existingValidation.valid && existingValidation.sid) {
    const existingSession = await convex.query(api.sessions.getSession, { sid: existingValidation.sid, serverSecret });
    if (existingSession) return sessionResponse(existingSession, existingValidation.refreshedToken);
  }
  const sid = generateSessionId();
  const session = await convex.mutation(api.sessions.createSession, { sid, ipHash, serverSecret });
  return sessionResponse(session, await createSessionToken(sid, ipHash));
}
