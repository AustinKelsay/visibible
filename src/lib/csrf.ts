import { randomBytes, timingSafeEqual } from "crypto";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from "./csrf-constants";

export { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from "./csrf-constants";

export function generateCsrfToken(): string { return randomBytes(32).toString("hex"); }

/**
 * Cookie options for CSRF token.
 * httpOnly: false - must be readable by JavaScript to send in header.
 * sameSite: strict - additional CSRF protection.
 */
export function getCsrfCookieOptions(token: string) {
  return {
    name: CSRF_COOKIE_NAME, value: token, httpOnly: false, // Must be readable by JS to include in header
    secure: process.env.NODE_ENV === "production", sameSite: "strict" as const, path: "/", maxAge: 60 * 60, // 1 hour
  };
}

/** Validate CSRF token using timing-safe comparison. Both cookie and header must be present and match. */
export function validateCsrfToken(request: Request, cookieToken: string | undefined): boolean {
  const headerToken = request.headers.get(CSRF_HEADER_NAME);
  // Both must be present
  if (!cookieToken || !headerToken) return false;
  // Lengths must match (prevents timing oracle)
  if (cookieToken.length !== headerToken.length) return false;
  const a = Buffer.from(cookieToken, "utf-8");
  const b = Buffer.from(headerToken, "utf-8");
  return timingSafeEqual(a, b);
}
