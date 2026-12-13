// What the browser does with a quote (#60): show its estimate and maximum, send its id with the paid request, and recognise
// the server's "quote stale" answer, which carries a fresh quote to accept.
export const QUOTE_STALE_ERROR = "Quote stale";
export type DisplayQuote = { quoteId: string; estimateCredits: number; maximumCredits: number; expiresAt: number };
/** "about 2 credits · at most 4": the estimate, then the most the guest can be charged, for after a paid button's name. */
export function quotePhrase(quote: Pick<DisplayQuote, "estimateCredits" | "maximumCredits">): string {
  return `about ${quote.estimateCredits} ${quote.estimateCredits === 1 ? "credit" : "credits"} · at most ${quote.maximumCredits}`;
}

/** "About 2 credits · at most 4": the quote phrase on its own. */
export function formatQuote(quote: Pick<DisplayQuote, "estimateCredits" | "maximumCredits">): string {
  const phrase = quotePhrase(quote);
  return phrase[0].toUpperCase() + phrase.slice(1);
}

export function parseQuote(value: unknown): DisplayQuote | null {
  if (!value || typeof value !== "object") return null;
  const { quoteId, estimateCredits, maximumCredits, expiresAt } = value as Record<string, unknown>;
  return typeof quoteId === "string" && typeof estimateCredits === "number" && typeof maximumCredits === "number" && typeof expiresAt === "number"
    ? { quoteId, estimateCredits, maximumCredits, expiresAt }
    : null;
}

export function parseStaleQuote(status: number, body: unknown): DisplayQuote | null {
  if (status !== 409 || !body || typeof body !== "object") return null;
  const { error, quote } = body as Record<string, unknown>;
  return error === QUOTE_STALE_ERROR ? parseQuote(quote) : null;
}

export function sameQuoteNumbers(
  a: Pick<DisplayQuote, "estimateCredits" | "maximumCredits"> | null | undefined,
  b: Pick<DisplayQuote, "estimateCredits" | "maximumCredits"> | null | undefined): boolean {
  return Boolean(a && b && a.estimateCredits === b.estimateCredits && a.maximumCredits === b.maximumCredits);
}
