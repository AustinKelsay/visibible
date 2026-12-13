/**
 * The chat quote protocol (#60) through the real routes: the composer's quote, its acceptance by one turn, the hold of
 * exactly the accepted maximum and settlement from actual usage within it. Quotes are stored and accepted by the real
 * Convex functions (convex-test); the wallet and the provider are controlled.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { convexTest } from "convex-test";
import { getFunctionName, type FunctionReference } from "convex/server";
import { simulateReadableStream } from "ai/test";
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider";
import schema from "../../../../../convex/schema";
import { modules } from "../../../../../tests/convex/modules";
import { fixtures, type Session } from "../shared/test-fixtures";

process.env.OPENROUTER_API_KEY = "test-api-key";
process.env.CONVEX_URL = "https://test.convex.cloud";
process.env.CONVEX_SERVER_SECRET = "test-server-secret";
process.env.SESSION_SECRET = "a".repeat(32);
process.env.IP_HASH_SECRET = "b".repeat(32);
const originalEnv = { ...process.env };

let quoteDb = convexTest(schema, modules);
const state = {
  sessions: new Map<string, Session>(),
  calls: [] as Array<{ action: string; args: Record<string, unknown> }>,
  holds: new Map<string, number>(),
  carry: new Map<string, number>(),
  rateLimited: [] as string[],
};
const sid = { value: "test-session" };
// $10 per million tokens each way. With no passage the system prompt is about 409 tokens: a typical turn (709 in, 1,000
// out) is 3 credits, the maximum (6,000 of history and the prompt in, 2,048 out) is 11.
const DEFAULT_PRICING = { prompt: "0.00001", completion: "0.00001", contextLength: 200_000 };
const pricing: { value: { prompt: string; completion: string; contextLength?: number } | null } = { value: DEFAULT_PRICING };
/** Prices of other models, by id; any model not named here costs `pricing.value`. */
const otherModelPricing = new Map<string, { prompt: string; completion: string }>();
const requestBody: { value: unknown } = { value: null };
const providerStreamImpl = vi.fn();

vi.mock("@/lib/validate-env", () => ({
  validateSecurityEnv: vi.fn(), validateSessionSecret: vi.fn(), validateIpHashSecret: vi.fn(),
  validateConvexSecret: vi.fn(), validateAdminSecret: vi.fn(), validateProxyConfig: vi.fn(),
}));
vi.mock("@/lib/origin", () => ({
  validateOrigin: vi.fn(() => true),
  invalidOriginResponse: vi.fn(() => new Response("Invalid origin", { status: 403 })),
}));
vi.mock("@/lib/session", () => ({
  validateSessionWithIp: vi.fn(async () => ({ valid: true, sid: sid.value, currentIpHash: "mock-ip-hash" })),
  getClientIp: vi.fn(() => "127.0.0.1"),
  hashIp: vi.fn(async () => "mock-ip-hash"),
  withSessionRefreshCookie: vi.fn((response: Response) => response),
}));
vi.mock("@/lib/request-body", () => ({
  readJsonBodyWithLimit: vi.fn(async () => requestBody.value),
  PayloadTooLargeError: class PayloadTooLargeError extends Error {},
  InvalidJsonError: class InvalidJsonError extends Error {},
  DEFAULT_MAX_BODY_SIZE: 1024 * 1024,
}));
vi.mock("@/lib/convex-client", () => ({
  getConvexClient: vi.fn(() => ({
    query: vi.fn(async (_ref: unknown, args: Record<string, unknown>) => ("keys" in args ? [] : state.sessions.get(args.sid as string) ?? null)),
    mutation: vi.fn(async (ref: FunctionReference<"mutation">, args: Record<string, unknown>) => {
      // Quotes are the real Convex functions.
      if (getFunctionName(ref).startsWith("quotes:")) return quoteDb.mutation(ref as never, args as never);
      state.rateLimited.push(args.endpoint as string);
      return { allowed: true, retryAfter: 0 };
    }),
    action: vi.fn(async (_ref: unknown, args: Record<string, unknown>) => {
      const session = state.sessions.get(args.sid as string);
      const generationId = args.generationId as string;
      if ("endpoint" in args && "estimatedCredits" in args) { state.calls.push({ action: "logAdminUsage", args }); return; }
      if (!session) return { success: false, error: "Session not found" };
      if (!("amount" in args)) {
        state.calls.push({ action: "releaseReservation", args });
        session.credits += state.holds.get(generationId) ?? 0;
        state.holds.delete(generationId);
        return { success: true, newBalance: session.credits };
      }
      const amount = args.amount as number;
      if (state.holds.has(generationId)) {
        state.calls.push({ action: "deductCredits", args });
        // The hold converts to the actual charge; the rest returns to the balance.
        // A chat turn's fraction joins the session's carried fraction, and only whole credits are taken (#493).
        const micro = args.actualMicroCredits as number | undefined;
        let charged = (args.actualAmount as number | undefined) ?? amount;
        if (micro !== undefined) {
          const total = (state.carry.get(session.sid) ?? 0) + micro;
          charged = Math.floor(total / 1_000_000);
          state.carry.set(session.sid, total - charged * 1_000_000);
        }
        session.credits += state.holds.get(generationId)! - charged;
        state.holds.delete(generationId);
        return { success: true, newBalance: session.credits, chargedCredits: charged };
      }
      state.calls.push({ action: "reserveCredits", args });
      if (session.credits < amount) return { success: false, error: "Insufficient credits", required: amount, available: session.credits };
      session.credits -= amount;
      state.holds.set(generationId, amount);
      return { success: true, newBalance: session.credits };
    }),
  })),
  getConvexServerSecret: vi.fn(() => "test-server-secret"),
}));
vi.mock("@ai-sdk/openai", async () => {
  const { MockLanguageModelV3 } = await import("ai/test");
  return { createOpenAI: vi.fn(() => ({ chat: vi.fn(() => new MockLanguageModelV3({ doStream: providerStreamImpl })) })) };
});
// Real pricing arithmetic; only the catalog lookup is controlled.
vi.mock("@/lib/chat-models", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chat-models")>()),
  DEFAULT_CHAT_MODEL: "test/model",
  chatModelReasoningEffort: vi.fn(() => undefined),
  getChatModelPricing: vi.fn(async (model: string) => otherModelPricing.get(model) ?? pricing.value),
}));

// Scripture from the server's reader, controlled: every chapter has 176 verses of about 100 estimated tokens.
vi.mock("@/lib/scripture", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scripture")>()),
  readChapter: vi.fn(async (bookId: string, chapter: number, translationId: string) => ({
    bookId, bookName: bookId, chapter, translationId, translationName: translationId,
    verses: Array.from({ length: 176 }, (_, index) => ({ bookId, bookName: bookId, chapter, verse: index + 1, text: `Verse ${index + 1}. ${"word ".repeat(60)}` })),
  })),
}));

const { POST: chat } = await import("../../chat/route");
const { POST: quoteRoute } = await import("../../chat/quote/route");

/** A provider answer with the usage it reports; no usage at all when `usage` is null. */
function answer(usage: { input?: number; output?: number } | null = { input: 1000, output: 1000 }, fail = false) {
  const chunks: LanguageModelV3StreamPart[] = [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "answer" }, { type: "text-delta", id: "answer", delta: "In the beginning." }, { type: "text-end", id: "answer" },
  ];
  if (fail) chunks.push({ type: "error", error: new Error("Synthetic provider failure") });
  chunks.push({ type: "finish", finishReason: { unified: fail ? "error" : "stop", raw: "stop" }, usage: {
    inputTokens: { total: usage?.input, noCache: usage?.input, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: usage?.output, text: usage?.output, reasoning: 0 },
  } as never });
  return { stream: simulateReadableStream({ chunks }) };
}

const post = (route: typeof chat, path: string) => route(new Request(`http://localhost:3000${path}`, { method: "POST", headers: { "Content-Type": "application/json" } }));
type Passage = { book: string; chapter: number; verseRange: string };
async function askQuote(model?: string, context?: Passage) {
  requestBody.value = { ...(model ? { model } : {}), ...(context ? { context, translation: "web" } : {}) };
  const response = await post(quoteRoute, "/api/chat/quote");
  return { status: response.status, body: await response.json() };
}
/** Send one turn; a streamed answer is read to the end, so settlement has run. */
async function send(quoteId?: string, extra: Record<string, unknown> = {}) {
  requestBody.value = { messages: fixtures.messages.valid, ...(quoteId === undefined ? {} : { quoteId }), ...extra };
  const response = await post(chat, "/api/chat");
  const text = await response.text();
  return { status: response.status, text, json: () => JSON.parse(text) as Record<string, unknown> & { quote: { quoteId: string; estimateCredits: number; maximumCredits: number; expiresAt: number } } };
}
const calls = (action: string) => state.calls.filter((call) => call.action === action).map((call) => call.args);
const credits = () => state.sessions.get(sid.value)!.credits;
const storedQuotes = () => quoteDb.run((ctx) => ctx.db.query("quotes").collect());
const setSession = (overrides: Partial<Session> = {}) => state.sessions.set("test-session", { ...fixtures.sessions.paidWithCredits, sid: "test-session", credits: 100, ...overrides });
const expectNothingStarted = () => {
  expect(calls("reserveCredits")).toHaveLength(0);
  expect(providerStreamImpl).not.toHaveBeenCalled();
};

describe("chat quotes and the maximum charge (#60)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    quoteDb = convexTest(schema, modules);
    state.sessions.clear(); state.calls.length = 0; state.holds.clear(); state.carry.clear(); state.rateLimited.length = 0;
    sid.value = "test-session";
    pricing.value = DEFAULT_PRICING;
    otherModelPricing.clear();
    setSession();
    providerStreamImpl.mockImplementation(async () => answer());
  });
  afterEach(() => { vi.useRealTimers(); process.env = { ...originalEnv }; });

  it("quotes the composer's model without holding anything: estimate, maximum, five-minute expiry", async () => {
    const before = Date.now();
    const { status, body } = await askQuote();
    expect(status).toBe(200);
    expect(body.quote).toEqual({ quoteId: expect.any(String), operation: "chat", policyVersion: "accepted-maximum-v1", estimateCredits: 2.14, maximumCredits: 11, expiresAt: expect.any(Number) });
    expect(body.quote.expiresAt - before).toBeGreaterThanOrEqual(5 * 60 * 1000);
    expect(await storedQuotes()).toMatchObject([{ sid: "test-session", operation: "chat", origin: "shown", estimateCredits: 2.14, maximumCredits: 11 }]);
    expect(state.rateLimited).toEqual(["chat-quote"]);
    expect(credits()).toBe(100);
    expectNothingStarted();
  });

  it("quote → accept → reserve → finish: holds exactly the accepted maximum once and charges actual usage", async () => {
    const { quote } = (await askQuote()).body;
    const turn = await send(quote.quoteId);
    expect(turn.status).toBe(200);
    expect(calls("reserveCredits")).toMatchObject([{ amount: 11, costUsd: 0.11 }]);
    // 1,000 tokens each way: 2.5 credits of the 11 held. Two whole credits are taken and half a credit is carried.
    expect(calls("deductCredits")).toMatchObject([{ amount: 11, actualMicroCredits: 2_500_000, actualCostUsd: 0.025 }]);
    expect(credits()).toBe(98);
    expect(state.carry.get("test-session")).toBe(500_000);
    expect(turn.text).toContain('"creditsCharged":2.5');
    expect(turn.text).toContain('"maximumCredits":11');
    expect(await storedQuotes()).toMatchObject([{ usedBy: expect.stringMatching(/^chat-/), chargedCredits: 2.5, usedFallbackEstimate: false }]);
  });

  it("quote → accept → provider failure → release: the whole hold returns and the quote cannot be used again", async () => {
    const { quote } = (await askQuote()).body;
    providerStreamImpl.mockImplementation(async () => answer({ input: 1000, output: 1000 }, true));
    const failed = await send(quote.quoteId);
    expect(failed.status).toBe(200);
    expect(calls("reserveCredits")).toMatchObject([{ amount: 11 }]);
    expect(calls("releaseReservation")).toHaveLength(1);
    expect(calls("deductCredits")).toHaveLength(0);
    expect(credits()).toBe(100);
    expect(failed.text).toContain('"creditsRefunded":11');
    expect((await storedQuotes())[0].chargedCredits).toBeUndefined();

    providerStreamImpl.mockImplementation(async () => answer());
    const again = await send(quote.quoteId);
    expect(again.status).toBe(409);
    expect(again.json()).toMatchObject({ error: "Quote stale", reason: "used", quote: { estimateCredits: 2.14, maximumCredits: 11 } });
    expect(calls("reserveCredits")).toHaveLength(1);
  });

  it("refuses an expired quote before any hold or provider call, and answers with a fresh one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-11-13T12:00:00Z"));
    const { quote } = (await askQuote()).body;
    vi.setSystemTime(Date.parse("2026-11-13T12:05:00Z"));
    const stale = await send(quote.quoteId);
    expect(stale.status).toBe(409);
    expect(stale.json()).toMatchObject({ error: "Quote stale", reason: "expired", quote: { estimateCredits: 2.14, maximumCredits: 11, expiresAt: Date.parse("2026-11-13T12:10:00Z") } });
    expectNothingStarted();
    expect((await send(stale.json().quote.quoteId)).status).toBe(200);
    expect(calls("reserveCredits")).toMatchObject([{ amount: 11 }]);
  });

  it("refuses a missing, tampered or other-session quote id the same way", async () => {
    const { quote } = (await askQuote()).body;
    for (const quoteId of [undefined, "not-a-quote", `${quote.quoteId.slice(0, -1)}${quote.quoteId.endsWith("a") ? "b" : "a"}`]) {
      const refused = await send(quoteId);
      expect(refused.status).toBe(409);
      expect(refused.json()).toMatchObject({ error: "Quote stale", reason: "missing", quote: { estimateCredits: 2.14, maximumCredits: 11 } });
    }
    state.sessions.set("other-session", { ...fixtures.sessions.paidWithCredits, sid: "other-session", credits: 100 });
    sid.value = "other-session";
    const other = await send(quote.quoteId);
    expect(other.status).toBe(409);
    expect(other.json()).toMatchObject({ error: "Quote stale", reason: "missing" });
    expectNothingStarted();
    sid.value = "test-session";
    expect((await send(quote.quoteId)).status).toBe(200);
  });

  it("refuses acceptance after the model's price changed, with a fresh quote at the new price", async () => {
    const { quote } = (await askQuote()).body;
    pricing.value = { ...DEFAULT_PRICING, completion: "0.00003" };
    const stale = await send(quote.quoteId);
    expect(stale.status).toBe(409);
    // Typical turn: (709 × $0.00001 + 1,000 × $0.00003) × 1.25 → 4.64 credits. Maximum: (6,409 × $0.00001 + 2,048 × $0.00003) × 1.25 → 16 credits.
    expect(stale.json()).toMatchObject({ error: "Quote stale", reason: "changed", quote: { estimateCredits: 4.64, maximumCredits: 16 } });
    expectNothingStarted();
    expect((await send(stale.json().quote.quoteId)).status).toBe(200);
    expect(calls("reserveCredits")).toMatchObject([{ amount: 16 }]);
  });

  it("issues no quote and starts no turn for a model whose maximum passes 100 credits, though its estimate does not", async () => {
    // $100 per million tokens each way: a typical turn is about 22 credits, the bounded maximum about 106.
    pricing.value = { prompt: "0.0001", completion: "0.0001" };
    const quote = await askQuote();
    expect(quote.status).toBe(400);
    expect(quote.body).toMatchObject({ error: "Request too expensive", maximum: 100 });
    expect(await storedQuotes()).toHaveLength(0);
    const turn = await send("any-quote");
    expect(turn.status).toBe(400);
    expect(turn.json()).toMatchObject({ error: "Request too expensive", maximum: 100 });
    expect(calls("reserveCredits")).toHaveLength(0);
  });

  it("refuses a quote issued for another model", async () => {
    const { quote } = (await askQuote("test/model")).body;
    const stale = await send(quote.quoteId, { model: "test/another-model" });
    expect(stale.status).toBe(409);
    expect(stale.json()).toMatchObject({ error: "Quote stale", reason: "changed" });
    expectNothingStarted();
  });

  it("never lets a cheap model's quote pay for a dearer model: the turn is refused with a quote at the dearer price", async () => {
    // The answering model can change in Advanced after the composer was quoted.
    otherModelPricing.set("test/dearer-model", { prompt: "0.00003", completion: "0.00003" });
    const cheap = (await askQuote("test/model")).body.quote;
    expect(cheap).toMatchObject({ estimateCredits: 2.14, maximumCredits: 11 });

    const stale = await send(cheap.quoteId, { model: "test/dearer-model" });
    expect(stale.status).toBe(409);
    // At $30 per million each way: typical (709 in, 1,000 out) × 1.25 → 6.41 credits; maximum (6,409 in, 2,048 out) × 1.25 → 32.
    expect(stale.json()).toMatchObject({ error: "Quote stale", reason: "changed", quote: { estimateCredits: 6.41, maximumCredits: 32 } });
    expectNothingStarted();
    // The cheap quote is still unused, and still cannot be spent on the dearer model.
    expect((await send(cheap.quoteId, { model: "test/dearer-model" })).status).toBe(409);
    expectNothingStarted();

    expect((await send(stale.json().quote.quoteId, { model: "test/dearer-model" })).status).toBe(200);
    expect(calls("reserveCredits")).toMatchObject([{ amount: 32 }]);
  });

  it("caps settlement at the accepted maximum when usage comes in above it", async () => {
    const { quote } = (await askQuote()).body;
    providerStreamImpl.mockImplementation(async () => answer({ input: 20_000, output: 5_000 })); // 31.25 credits at these prices
    const turn = await send(quote.quoteId);
    expect(turn.status).toBe(200);
    // The charge is capped; the daily limit still counts what the turn was worth.
    expect(calls("deductCredits")).toMatchObject([{ amount: 11, actualMicroCredits: 11_000_000, actualCostUsd: 0.3125 }]);
    expect(credits()).toBe(89);
    expect(turn.text).toContain('"creditsCharged":11');
    expect(turn.text).toContain('"actualCredits":31.25');
    expect((await storedQuotes())[0]).toMatchObject({ chargedCredits: 11, usedFallbackEstimate: false });
  });

  it("charges the accepted estimate when the provider reports no usage, and records the charge as estimated", async () => {
    const { quote } = (await askQuote()).body;
    providerStreamImpl.mockImplementation(async () => answer(null));
    const turn = await send(quote.quoteId);
    expect(turn.status).toBe(200);
    expect(calls("deductCredits")).toMatchObject([{ amount: 11, actualMicroCredits: 2_140_000 }]);
    expect(credits()).toBe(98);
    expect((await storedQuotes())[0]).toMatchObject({ chargedCredits: 2.14, usedFallbackEstimate: true });
  });

  it.each([
    ["only the input count", { input: 1000 }],
    ["only the output count", { output: 1000 }],
  ])("charges the accepted estimate when the provider reports %s", async (_name, usage) => {
    const { quote } = (await askQuote()).body;
    providerStreamImpl.mockImplementation(async () => answer(usage));
    expect((await send(quote.quoteId)).status).toBe(200);
    expect(calls("deductCredits")).toMatchObject([{ amount: 11, actualMicroCredits: 2_140_000 }]);
    expect((await storedQuotes())[0]).toMatchObject({ chargedCredits: 2.14, usedFallbackEstimate: true });
  });

  it("charges a reported zero as actual usage: nothing, with no one-credit minimum", async () => {
    const { quote } = (await askQuote()).body;
    providerStreamImpl.mockImplementation(async () => answer({ input: 0, output: 0 }));
    expect((await send(quote.quoteId)).status).toBe(200);
    expect(calls("deductCredits")).toMatchObject([{ amount: 11, actualMicroCredits: 0 }]);
    expect(credits()).toBe(100);
    expect((await storedQuotes())[0]).toMatchObject({ chargedCredits: 0, usedFallbackEstimate: false });
  });

  it("refuses reuse of a quote id by a second turn", async () => {
    const { quote } = (await askQuote()).body;
    expect((await send(quote.quoteId)).status).toBe(200);
    const reused = await send(quote.quoteId);
    expect(reused.status).toBe(409);
    expect(reused.json()).toMatchObject({ error: "Quote stale", reason: "used" });
    expect(calls("reserveCredits")).toHaveLength(1);
    expect(providerStreamImpl).toHaveBeenCalledTimes(1);
    expect(credits()).toBe(98);
  });

  it("requires the whole maximum to be affordable, when quoting and when sending", async () => {
    setSession({ credits: 10 });
    const quoted = await askQuote();
    expect(quoted.status).toBe(402);
    expect(quoted.body).toMatchObject({ error: "Insufficient credits", required: 11, available: 10 });
    const turn = await send("any");
    expect(turn.status).toBe(402);
    expect(turn.json()).toMatchObject({ error: "Insufficient credits", required: 11, available: 10 });
    expect(await storedQuotes()).toHaveLength(0);
    expectNothingStarted();
  });

  it("gives the owner nothing to accept and lets the owner chat without a quote", async () => {
    setSession({ tier: "admin", credits: 0 });
    expect(await askQuote()).toEqual({ status: 200, body: { quote: null } });
    expect((await send()).status).toBe(200);
    expect(calls("reserveCredits")).toHaveLength(0);
    expect(calls("logAdminUsage")).toHaveLength(1);
    expect(await storedQuotes()).toHaveLength(0);
  });

  describe("with the chapter so far", () => {
    const firstVerse: Passage = { book: "Psalms", chapter: 119, verseRange: "1" };
    const deepVerse: Passage = { book: "Psalms", chapter: 119, verseRange: "40" };

    it("quotes more for a question deep in a chapter than at its first verse, and the turn accepts that quote", async () => {
      const first = (await askQuote(undefined, firstVerse)).body.quote;
      const deep = (await askQuote(undefined, deepVerse)).body.quote;
      expect(deep.maximumCredits).toBeGreaterThan(first.maximumCredits);
      expect(deep.estimateCredits).toBeGreaterThan(first.estimateCredits);

      const turn = await send(deep.quoteId, { context: deepVerse, translation: "web" });
      expect(turn.status).toBe(200);
      expect(calls("reserveCredits")).toMatchObject([{ amount: deep.maximumCredits }]);
    });

    it("refuses a quote issued for a shorter context, with a fresh quote for this one", async () => {
      const first = (await askQuote(undefined, firstVerse)).body.quote;
      const deep = (await askQuote(undefined, deepVerse)).body.quote;
      const stale = await send(first.quoteId, { context: deepVerse, translation: "web" });
      expect(stale.status).toBe(409);
      expect(stale.json()).toMatchObject({ error: "Quote stale", reason: "changed", quote: { maximumCredits: deep.maximumCredits } });
      expectNothingStarted();
    });

    it("still refuses a question whose larger context passes the 100-credit cap, when quoting and when sending", async () => {
      // $100 per million input tokens: about 82 credits at the first verse, over 100 with the chapter so far.
      pricing.value = { prompt: "0.0001", completion: "0", contextLength: 200_000 };
      expect((await askQuote(undefined, firstVerse)).status).toBe(200);
      const quoted = await askQuote(undefined, deepVerse);
      expect(quoted.status).toBe(400);
      expect(quoted.body).toMatchObject({ error: "Request too expensive", maximum: 100 });
      const turn = await send("any-quote", { context: deepVerse, translation: "web" });
      expect(turn.status).toBe(400);
      expect(turn.json()).toMatchObject({ error: "Request too expensive", maximum: 100 });
      expect(calls("reserveCredits")).toHaveLength(0);
    });

    it("refuses to quote an unknown passage or translation", async () => {
      expect((await askQuote(undefined, { book: "Psalms", chapter: 119, verseRange: "200" })).status).toBe(400);
      requestBody.value = { context: firstVerse, translation: "not-a-translation" };
      expect((await post(quoteRoute, "/api/chat/quote")).status).toBe(400);
      expect(await storedQuotes()).toHaveLength(0);
    });
  });

  it("does not quote a model that cannot be priced", async () => {
    pricing.value = null;
    expect((await askQuote("test/unknown")).status).toBe(400);
    expect(await storedQuotes()).toHaveLength(0);
  });
});
