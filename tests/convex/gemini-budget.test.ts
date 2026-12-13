import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";
import { modules } from "./modules";

const SECRET = "gemini-budget-secret";
const dec13 = Date.parse("2026-12-13T18:00:00Z");

beforeEach(() => {
  process.env.CONVEX_SERVER_SECRET = SECRET;
  vi.useFakeTimers();
  vi.setSystemTime(dec13);
});
afterEach(() => vi.useRealTimers());

function setup() {
  const t = convexTest(schema, modules);
  let next = 0;
  const reserve = (estimatedCostUsd = 0.05, monthlyBudgetUsd = 90, generationId = `gen-${++next}`) =>
    t.mutation(api.geminiBudget.reserve, { generationId, estimatedCostUsd, monthlyBudgetUsd, serverSecret: SECRET });
  const settle = (
    generationId: string,
    outcome: "settled" | "returned",
    opts?: { costUsd?: number; cooldownMs?: number; fallbackReason?: string },
  ) =>
    t.mutation(api.geminiBudget.settle, { generationId, outcome, ...opts, serverSecret: SECRET });
  const report = (month?: string) =>
    t.query(api.geminiBudget.report, { ...(month ? { month } : {}), serverSecret: SECRET });
  const budgetRow = (period: string) =>
    t.run((ctx) => ctx.db.query("directGeminiBudget").withIndex("by_period", (q) => q.eq("period", period)).unique());
  return { t, reserve, settle, report, budgetRow };
}

describe("direct Gemini monthly image budget", () => {
  it("reserves up to the monthly cap, blocks once exhausted, and resets on a new UTC month", async () => {
    const { reserve, report, budgetRow } = setup();
    expect(await reserve(45, 90, "g1")).toEqual({ allowed: true, month: "2026-12", remainingUsd: 45 });
    expect(await reserve(45, 90, "g2")).toEqual({ allowed: true, month: "2026-12", remainingUsd: 0 });
    expect(await reserve(0.05, 90, "g3")).toEqual({ allowed: false, reason: "budget", monthSpentUsd: 90 });
    expect(await report()).toMatchObject({ month: "2026-12", spentUsd: 90, images: 2 });
    expect(await budgetRow("2026-12")).toMatchObject({ spentUsd: 90, images: 2 });

    // Next UTC month starts fresh.
    vi.setSystemTime(Date.parse("2027-01-01T00:00:01Z"));
    expect(await reserve(0.05, 90, "g4")).toEqual({ allowed: true, month: "2027-01", remainingUsd: 89.95 });
    expect(await report()).toMatchObject({ month: "2027-01", spentUsd: 0.05, images: 1 });
  });

  it("prevents concurrent bursts from exceeding the monthly cap", async () => {
    const { reserve } = setup();
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => reserve(0.05, 0.2, `burst-${i}`)));
    expect(results.filter((r) => r.allowed)).toHaveLength(4);
    expect(results.filter((r) => !r.allowed)).toHaveLength(6);
  });

  it("settles actual cost, keeps estimate when cost is missing, and returns failed calls", async () => {
    const { reserve, settle, report } = setup();
    await reserve(0.06, 90, "known");
    await reserve(0.06, 90, "unknown");
    await reserve(0.06, 90, "failed");

    expect(await settle("known", "settled", { costUsd: 0.051 })).toEqual({ settled: true, monthSpentUsd: 0.171 });
    expect(await settle("unknown", "settled")).toEqual({ settled: true, monthSpentUsd: 0.171 });
    expect(await settle("failed", "returned")).toEqual({ settled: true, monthSpentUsd: 0.111 });
    expect(await report()).toMatchObject({ month: "2026-12", spentUsd: 0.111, images: 2 });

    // Settling again is a no-op.
    expect(await settle("known", "settled", { costUsd: 0 })).toEqual({ settled: false, monthSpentUsd: 0.111 });
    expect(await settle("failed", "returned")).toEqual({ settled: false, monthSpentUsd: 0.111 });
  });

  it("is idempotent when the same generationId is reserved twice", async () => {
    const { reserve, report } = setup();
    expect(await reserve(0.05, 90, "same")).toEqual({ allowed: true, month: "2026-12", remainingUsd: 89.95 });
    expect(await reserve(0.05, 90, "same")).toEqual({ allowed: true, month: "2026-12", remainingUsd: 89.95 });
    expect(await report()).toMatchObject({ spentUsd: 0.05, images: 1 });
  });

  it("applies a cooldown on fallback errors and resumes once the cooldown expires", async () => {
    const { reserve, settle, report } = setup();
    await reserve(0.05, 90, "rate-limited");
    await settle("rate-limited", "returned", { cooldownMs: 60_000, fallbackReason: "http_429" });

    const blocked = await reserve(0.05, 90, "next");
    expect(blocked).toEqual({ allowed: false, reason: "cooldown", cooldownUntil: dec13 + 60_000 });
    expect(await report()).toMatchObject({ spentUsd: 0, images: 0, cooldownUntil: dec13 + 60_000, lastFallbackReason: "http_429" });

    // After cooldown expires, Gemini routing resumes cleanly.
    vi.setSystemTime(dec13 + 60_001);
    expect(await reserve(0.05, 90, "after-cooldown")).toEqual({ allowed: true, month: "2026-12", remainingUsd: 89.95 });
  });

  it("settles against the reservation month across a month boundary", async () => {
    const { reserve, settle, report } = setup();
    vi.setSystemTime(Date.parse("2026-12-31T23:59:58Z"));
    await reserve(0.06, 90, "cross-month");
    vi.setSystemTime(Date.parse("2027-01-01T00:00:05Z"));
    await settle("cross-month", "settled", { costUsd: 0.05 });

    expect(await report("2026-12")).toMatchObject({ spentUsd: 0.05, images: 1 });
    expect(await report("2027-01")).toMatchObject({ spentUsd: 0, images: 0 });
  });

  it("cleans up old reservations while retaining monthly budget summaries", async () => {
    const { t, reserve, settle, report } = setup();
    await reserve(0.05, 90, "old-gen");
    await settle("old-gen", "settled", { costUsd: 0.05 });

    vi.setSystemTime(dec13 + 36 * 24 * 60 * 60 * 1000);
    const cleaned = await t.mutation(internal.geminiBudget.cleanup, {});
    expect(cleaned).toEqual({ reservations: 1 });
    expect(await report("2026-12")).toMatchObject({ spentUsd: 0.05, images: 1 });
  });
});
