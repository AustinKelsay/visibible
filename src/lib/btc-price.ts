interface CoinbaseResponse { data: { amount: string; currency: string; }; }

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
let cachedPrice: number | null = null;
let cacheTimestamp = 0;

/** Fetch current BTC price in USD from Coinbase. Results are cached for 5 minutes to avoid rate limits. */
export async function getBtcPrice(): Promise<number> {
  const now = Date.now();
  if (cachedPrice !== null && now - cacheTimestamp < CACHE_TTL_MS) return cachedPrice;
  try {
    const response = await fetch(
      "https://api.coinbase.com/v2/prices/BTC-USD/spot",
      {
        headers: { Accept: "application/json" },
        // Short timeout to avoid blocking
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!response.ok) throw new Error(`Coinbase API error: ${response.status}`);
    const data: CoinbaseResponse = await response.json();
    const price = parseFloat(data.data.amount);
    if (isNaN(price) || price <= 0) throw new Error("Invalid price from Coinbase");
    cachedPrice = price;
    cacheTimestamp = now;
    return price;
  } catch (error) {
    if (cachedPrice !== null) {
      console.warn("Failed to fetch BTC price, using stale cache:", error);
      return cachedPrice;
    }
    throw error;
  }
}

export function usdToSats(usd: number, btcPrice: number): number {
  // 1 BTC = 100,000,000 sats
  const btcAmount = usd / btcPrice;
  const sats = Math.round(btcAmount * 100_000_000);
  return sats;
}
