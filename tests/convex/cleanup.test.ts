import { convexTest } from "convex-test";
import { describe, it, expect, vi, afterEach } from "vitest";
import schema from "../../convex/schema";
import { internal } from "../../convex/_generated/api";
import { modules } from "./modules";

const session = (sid: string, credits = 0) => ({
  sid, credits, tier: "paid", createdAt: 1, lastSeenAt: 1, expiresAt: 2,
});
afterEach(() => vi.useRealTimers());

describe("expired-session retention", () => {
  it("retains funds, ledger links and invoices while deleting only empty unlinked sessions", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      for (const sid of ["empty", "funded", "ledger", "invoice"]) {
        await ctx.db.insert("sessions", session(sid, sid === "funded" ? 100 : 0));
      }
      await ctx.db.insert("creditLedger", { sid: "ledger", delta: -1, reason: "reservation", createdAt: 1, generationId: "held" });
      await ctx.db.insert("invoices", { sid: "invoice", invoiceId: "pending", status: "expired", amountUsd: 1, amountSats: 1000, bolt11: "synthetic", createdAt: 1, expiresAt: 2 });
    });
    const preview = await t.mutation(internal.cleanup.cleanupExpiredSessions, { dryRun: true });
    expect(preview).toMatchObject({ deleted: 0, eligible: 1, retained: 3 });
    expect(await t.run((ctx) => ctx.db.query("sessions").collect())).toHaveLength(4);
    expect(await t.mutation(internal.cleanup.cleanupExpiredSessions, {})).toMatchObject({ deleted: 1, retained: 3 });
    const rows = await t.run((ctx) => ctx.db.query("sessions").collect());
    expect(rows.map((row) => row.sid).sort()).toEqual(["funded", "invoice", "ledger"]);
  });

  it("continues beyond a retained first page without looping or starving later eligible rows", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) await ctx.db.insert("sessions", session(`funded-${i}`, 1));
      await ctx.db.insert("sessions", { ...session("empty"), expiresAt: 3 });
    });
    expect(await t.mutation(internal.cleanup.cleanupExpiredSessions, {})).toMatchObject({ scanned: 50, retained: 50, hasMore: true });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const rows = await t.run((ctx) => ctx.db.query("sessions").collect());
    expect(rows).toHaveLength(60);
    expect(rows.some((row) => row.sid === "empty")).toBe(false);
  });

  it("does not delete sessions whose access/storage expiry has not elapsed", async () => {
    const t = convexTest(schema, modules);
    await t.run((ctx) => ctx.db.insert("sessions", { ...session("active"), expiresAt: Date.now() + 60000 }));
    expect(await t.mutation(internal.cleanup.cleanupExpiredSessions, {})).toMatchObject({ deleted: 0, scanned: 0 });
  });
  it("resumes after the run budget instead of starving rows behind retained sessions", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      for (let i = 0; i < 1001; i++) await ctx.db.insert("sessions", session(`retained-${i}`, 1));
      await ctx.db.insert("sessions", session("eventual-empty"));
    });
    await t.mutation(internal.cleanup.cleanupExpiredSessions, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run((ctx) => ctx.db.query("sessions").withIndex("by_sid", (q) => q.eq("sid", "eventual-empty")).first())).not.toBeNull();
    await t.mutation(internal.cleanup.cleanupExpiredSessions, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run((ctx) => ctx.db.query("sessions").withIndex("by_sid", (q) => q.eq("sid", "eventual-empty")).first())).toBeNull();
  });

});

describe("retention windows", () => {
  it("continues through full rate-limit pages and keeps rows exactly at the cutoff", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const hour = 3600000;
    await t.run(async ctx => {
      for (let i = 0; i <= 251; i++) {
        await ctx.db.insert("rateLimits", {
          identifier: String(i), endpoint: "chat", count: 1, windowStart: Date.now() - hour - i,
        });
      }
      for (const age of [hour, 24 * hour, 25 * hour]) {
        await ctx.db.insert("adminLoginAttempts", { ipHash: String(age), attemptCount: 1, lastAttempt: Date.now() - age });
      }
    });
    expect(await t.mutation(internal.cleanup.cleanupStaleRateLimits, {})).toEqual({
      deleted: 251, pagesScanned: 2, hasMore: false,
    });
    expect(await t.mutation(internal.cleanup.cleanupAdminLoginAttempts, {})).toEqual({
      deleted: 1, pagesScanned: 1, hasMore: false,
    });
  });

  it("retains unprocessed costs and expires only older feedback and audit rows", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const day = 86400000;
    await t.run(async ctx => {
      for (const status of ["pending", "processed"]) {
        await ctx.db.insert("costEventOutbox", {
          eventType: "test", payload: {}, status, attemptCount: 0, nextRetryAt: Date.now() - 8 * day,
          createdAt: 1, updatedAt: 1,
        });
      }
      for (const age of [364, 365, 366]) {
        const createdAt = Date.now() - age * day;
        await ctx.db.insert("feedback", { message: "Test", createdAt });
        await ctx.db.insert("adminAuditLog", {
          sid: "test", endpoint: "chat", modelId: "test", estimatedCredits: 0, estimatedCostUsd: 0, createdAt,
        });
      }
    });
    expect(await t.mutation(internal.cleanup.cleanupProcessedCostEvents, {})).toEqual({ deleted: 1 });
    expect(await t.run(ctx => ctx.db.query("costEventOutbox").unique())).toMatchObject({ status: "pending" });
    expect(await t.mutation(internal.cleanup.cleanupOldFeedback, {})).toEqual({ deleted: 1 });
    expect(await t.mutation(internal.cleanup.cleanupAdminAuditLog, {})).toEqual({ deleted: 1 });
  });
});
