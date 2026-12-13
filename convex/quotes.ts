// Quotes (#60): the estimate and maximum charge shown to a guest before paid work, and the one acceptance of each. The Next.js
// server computes the terms (operation, price fingerprint, policy version, estimate, maximum) from the request it is about to
// make; this module stores them, and accepts a quote only when the terms presented at acceptance are the stored ones, the
// quote belongs to the session, has not expired and has not been used.
import { v } from "convex/values";
import { mutation } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { quoteTerms } from "./schema";
import { validateServerSecret } from "./_helpers/auth";

export const QUOTE_TTL_MS = 5 * 60 * 1000;
/** What the guest's browser is given: never the session or the fingerprint. */
function publicQuote(quote: Pick<Doc<"quotes">, "_id" | "operation" | "policyVersion" | "estimateCredits" | "maximumCredits" | "expiresAt">) {
  return {
    quoteId: quote._id as string, operation: quote.operation, policyVersion: quote.policyVersion,
    estimateCredits: quote.estimateCredits, maximumCredits: quote.maximumCredits, expiresAt: quote.expiresAt,
  };
}

export type PublicQuote = ReturnType<typeof publicQuote>;
export const create = mutation({
  args: { ...quoteTerms, usedBy: v.optional(v.string()), serverSecret: v.string() },
  handler: async (ctx, { serverSecret, usedBy, ...args }): Promise<PublicQuote> => {
    validateServerSecret(serverSecret);
    const whole = (credits: number) => Number.isSafeInteger(credits) && credits >= 1;
    // A chat turn is charged its fraction of a credit (#493), so its estimate is in hundredths; the maximum, which is
    // held, is whole.
    const hundredths = (credits: number) => Number.isFinite(credits) && credits >= 0.01 &&
      Math.abs(credits * 100 - Math.round(credits * 100)) < 1e-9;
    const estimateValid = args.operation === "chat" ? hundredths(args.estimateCredits) : whole(args.estimateCredits);
    if (!estimateValid || !whole(args.maximumCredits) || args.estimateCredits > args.maximumCredits) {
      throw new Error("A quote needs an estimate (whole credits, or hundredths for chat) that does not exceed its whole maximum");
    }
    const now = Date.now();
    const terms = { ...args, createdAt: now, expiresAt: now + QUOTE_TTL_MS };
    const id = await ctx.db.insert("quotes", usedBy === undefined
      ? { ...terms, origin: "shown" }
      : { ...terms, origin: "automatic", usedAt: now, usedBy });
    return publicQuote({ _id: id, ...terms });
  },
});

export type QuoteRefusal = "missing" | "used" | "expired" | "changed";

// Accept a quote for one operation. Refused, with nothing changed, when the quote does not exist or belongs to another session
// ("missing" for both), was already accepted by another operation ("used"), is past its expiry ("expired"), or was issued for
// different terms than the request about to be made ("changed"). The same operation accepting again on the same terms is a
// replay of a repeated delivery, not a second use.
export const accept = mutation({
  args: { ...quoteTerms, quoteId: v.string(), usedBy: v.string(), serverSecret: v.string() },
  handler: async (ctx, args): Promise<
    { accepted: true; replay: boolean; estimateCredits: number; maximumCredits: number } | { accepted: false; reason: QuoteRefusal }
  > => {
    validateServerSecret(args.serverSecret);
    const id = ctx.db.normalizeId("quotes", args.quoteId);
    const quote = id ? await ctx.db.get(id) : null;
    if (!quote || quote.sid !== args.sid) return { accepted: false, reason: "missing" };
    const accepted = { accepted: true as const, estimateCredits: quote.estimateCredits, maximumCredits: quote.maximumCredits };
    // The terms are checked first, for a replay too: an operation that accepted a quote and is retried after the
    // price moved must not be let through at the new price on the strength of the old acceptance.
    const sameTerms = quote.operation === args.operation && quote.fingerprint === args.fingerprint && quote.policyVersion === args.policyVersion &&
      quote.estimateCredits === args.estimateCredits && quote.maximumCredits === args.maximumCredits;
    if (quote.usedAt !== undefined) {
      if (quote.usedBy !== args.usedBy) return { accepted: false, reason: "used" };
      return sameTerms ? { ...accepted, replay: true } : { accepted: false, reason: "changed" };
    }
    if (Date.now() >= quote.expiresAt) return { accepted: false, reason: "expired" };
    if (!sameTerms) return { accepted: false, reason: "changed" };
    await ctx.db.patch(quote._id, { usedAt: Date.now(), usedBy: args.usedBy });
    return { ...accepted, replay: false };
  },
});

/** Record a chat turn's final charge on its accepted quote, and whether it came from the estimate. */
export const recordSettlement = mutation({
  args: { quoteId: v.string(), usedBy: v.string(), chargedCredits: v.number(), usedFallbackEstimate: v.boolean(), serverSecret: v.string() },
  handler: async (ctx, args): Promise<{ recorded: boolean }> => {
    validateServerSecret(args.serverSecret);
    const id = ctx.db.normalizeId("quotes", args.quoteId);
    const quote = id ? await ctx.db.get(id) : null;
    if (!quote || quote.usedBy !== args.usedBy || quote.chargedCredits !== undefined) return { recorded: false };
    await ctx.db.patch(quote._id, { chargedCredits: args.chargedCredits, usedFallbackEstimate: args.usedFallbackEstimate });
    return { recorded: true };
  },
});
