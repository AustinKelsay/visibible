import { NextResponse } from "next/server";
import { getConvexClient, getConvexServerSecret } from "@/lib/convex-client";
import { validateSessionWithIp, withSessionRefreshCookie } from "@/lib/session";
import { isLightningConfigured } from "@/lib/lightning";
import { validateOrigin, invalidOriginResponse } from "@/lib/origin";
import { emitMetric, logWarn, redactSid, type RequestObservabilityContext } from "@/lib/observability";
import { api } from "../../../../convex/_generated/api";

export async function invoiceAccess(request: Request, context: RequestObservabilityContext, endpoint: "invoice" | "invoice-status") {
  if (!validateOrigin(request)) return invalidOriginResponse() as NextResponse;
  const unavailable = () => NextResponse.json({ error: "Payment system not available" }, { status: 503 });
  const convex = getConvexClient();
  if (!convex) return unavailable();
  let serverSecret: string;
  try {
    serverSecret = getConvexServerSecret();
  } catch {
    console.error(`[${endpoint}] CONVEX_SERVER_SECRET not configured`);
    return unavailable();
  }
  const creating = endpoint === "invoice";
  if (creating && !isLightningConfigured()) return NextResponse.json({ error: "Lightning payments not configured" }, { status: 503 });
  const { valid, sid, currentIpHash, refreshedToken } = await validateSessionWithIp(request);
  if (!valid || !sid || !currentIpHash) return NextResponse.json({ error: "Session required" }, { status: 401 });
  const withSessionRefresh = (response: Response) => withSessionRefreshCookie(response, refreshedToken) as NextResponse;
  // Creation shares a limit across sessions on one IP. Polling is scoped to the individual wallet.
  const identifier = creating ? currentIpHash : `${currentIpHash}:${sid}`;
  const { allowed, retryAfter } = await convex.mutation(api.rateLimit.checkRateLimit, { identifier, endpoint, serverSecret });
  if (allowed) return { convex, serverSecret, sid, withSessionRefresh };
  const { route, requestId } = context;
  emitMetric("api_rate_limit_blocks_total", { route, endpoint });
  logWarn("api.rate_limited", { route, requestId, retryAfter, ...(creating && { sid: redactSid(sid) }) });
  return withSessionRefresh(NextResponse.json({
    error: creating ? "Too many invoice creation requests" : "Too many invoice status requests",
    message: creating ? "Please wait before creating more invoices." : "Please wait before checking invoice status again.",
    retryAfter,
  }, { status: 429, headers: { "Retry-After": String(retryAfter || 60) } }));
}
