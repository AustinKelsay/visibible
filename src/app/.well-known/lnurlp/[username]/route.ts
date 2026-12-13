import { checkIpRateLimit } from "@/lib/route-rate-limit";
import { paymentOrigin } from "@/lib/payment-origin";
const LNURLP_UPSTREAM_TIMEOUT_MS = 10_000;
const LNURLP_UPSTREAM_TIMEOUT_WITH_FALLBACK_MS = 3_000;
const LNURLP_FALLBACK_TIMEOUT_MS = 5_000;
const LNURLP_FALLBACK_USERNAME = "pay";
interface RouteParams { params: Promise<{ username: string }>; }

function lnurlpResponse(body: string, status: number) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" },
  });
}

function getFallbackUrl(username: string, incomingSearchParams: URLSearchParams): string | null {
  if (username.toLowerCase() !== LNURLP_FALLBACK_USERNAME) return null;
  const raw = process.env.LNURLP_FALLBACK_URL?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const configuredKeys = new Set(url.searchParams.keys());
  for (const [key, value] of incomingSearchParams) {
    if (!configuredKeys.has(key)) url.searchParams.append(key, value);
  }
  return url.toString();
}

async function fetchFallback(fallbackUrl: string): Promise<Response | null> {
  try {
    const fallback = await fetch(fallbackUrl, {
      headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(LNURLP_FALLBACK_TIMEOUT_MS),
    });
    if (!fallback.ok) return null;
    return lnurlpResponse(await fallback.text(), fallback.status);
  } catch {
    return null;
  }
}

// Vercel reserves /.well-known, so LUD-16 discovery is proxied here instead of in vercel.json.
export async function GET(request: Request, { params }: RouteParams) {
  const limit = await checkIpRateLimit(request, "lnurlp");
  if (!limit.allowed) return lnurlpResponse(JSON.stringify({ status: "ERROR", reason: "Too many requests" }), 429);
  const { username } = await params;
  const requestUrl = new URL(request.url);
  const fallbackUrl = getFallbackUrl(username, requestUrl.searchParams);
  const origin = paymentOrigin();
  if (!origin) {
    const fallback = fallbackUrl && await fetchFallback(fallbackUrl);
    return fallback || lnurlpResponse(JSON.stringify({ status: "ERROR", reason: "Payment server unavailable" }), 503);
  }
  const upstreamUrl = `${origin}/.well-known/lnurlp/${encodeURIComponent(username)}${requestUrl.search}`;
  const upstreamTimeoutMs = fallbackUrl ? LNURLP_UPSTREAM_TIMEOUT_WITH_FALLBACK_MS : LNURLP_UPSTREAM_TIMEOUT_MS;
  let primaryResponse: Response | null = null;
  try {
    const upstream = await fetch(upstreamUrl, {
      headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(upstreamTimeoutMs),
    });
    primaryResponse = lnurlpResponse(await upstream.text(), upstream.status);
  } catch {
    primaryResponse = null;
  }
  if (primaryResponse && primaryResponse.status < 500) return primaryResponse;
  if (fallbackUrl) {
    const fallbackResponse = await fetchFallback(fallbackUrl);
    if (fallbackResponse) return fallbackResponse;
  }
  if (primaryResponse) return primaryResponse;
  return lnurlpResponse(JSON.stringify({ status: "ERROR", reason: "Lightning service unavailable" }), 502);
}
