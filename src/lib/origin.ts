function getAllowedOrigins(): string[] {
  const origins: string[] = [];
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) origins.push(appUrl);
  if (process.env.NODE_ENV !== "production") {
    origins.push("http://localhost:3000");
    origins.push("http://127.0.0.1:3000");
  }
  return origins;
}

// Validate that a request comes from an allowed origin. Same-origin requests (no Origin header) are always allowed.
// Cross-origin requests must have an origin in the allowlist.
export function validateOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  // Allow if the request is same-origin with the target URL.
  // This keeps production safe even when NEXT_PUBLIC_APP_URL isn't configured.
  try {
    const requestOrigin = new URL(request.url).origin;
    if (origin === requestOrigin) return true;
  } catch {
  }
  const allowedOrigins = getAllowedOrigins();
  return allowedOrigins.includes(origin);
}

/** Create a 403 response for invalid origin. */
export function invalidOriginResponse(): Response {
  return Response.json({ error: "Forbidden", message: "Invalid request origin" }, { status: 403 });
}
