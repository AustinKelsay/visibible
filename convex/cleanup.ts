import { internalMutation, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { v } from "convex/values";

const CLEANUP_PAGE_SIZE = 250;
const CLEANUP_MAX_PAGES_PER_RUN = 20;

// Access expiry never deletes financial ownership. Only empty, unlinked sessions are eligible. A cursor advances past retained
// rows instead of rescanning them.
export const cleanupExpiredSessions = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())), dryRun: v.optional(v.boolean()), cutoff: v.optional(v.number()),
    epoch: v.optional(v.number()), pageCount: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{
    deleted: number; eligible: number; retained: number; scanned: number; hasMore: boolean; cursor: string | null; cutoff: number;
  }> => {
    const checkpoint = args.dryRun ? null : await ctx.db.query("maintenanceState")
      .withIndex("by_key", (q) => q.eq("key", "expired-sessions")).unique();
    if (args.epoch !== undefined && (!checkpoint || checkpoint.epoch !== args.epoch || checkpoint.cursor !== (args.cursor ?? null))) {
      return { deleted: 0, eligible: 0, retained: 0, scanned: 0, hasMore: false, cursor: null, cutoff: args.cutoff ?? 0 };
    }
    const epoch = args.epoch ?? (checkpoint?.epoch ?? 0) + 1;
    const cutoff = args.cutoff ?? (checkpoint?.cutoff || Date.now());
    const startCursor = args.cursor ??
      (args.cutoff !== undefined && args.cutoff !== checkpoint?.cutoff ? null : checkpoint?.cursor) ?? null;
    let deleted = 0;
    let eligible = 0;
    let retained = 0;
    const batch = await ctx.db.query("sessions").withIndex("by_expiresAt", (q) => q.gt("expiresAt", 0).lt("expiresAt", cutoff))
      .paginate({ cursor: startCursor, numItems: 50 });
    for (const session of batch.page) {
      const linked = session.credits !== 0 || await ctx.db.query("creditLedger")
        .withIndex("by_sid", (q) => q.eq("sid", session.sid)).first() ||
        await ctx.db.query("invoices").withIndex("by_sid", (q) => q.eq("sid", session.sid)).first() ||
        await ctx.db.query("bulkGenerations").withIndex("by_sid_createdAt", (q) => q.eq("sid", session.sid)).first() ||
        await ctx.db.query("imageGenerationRequests").withIndex("by_sid_createdAt", (q) => q.eq("sid", session.sid)).first();
      if (linked) {
        retained += 1;
        continue;
      }
      eligible += 1;
      if (!args.dryRun) {
        await ctx.db.delete(session._id);
        deleted += 1;
      }
    }
    const cursor = batch.isDone ? null : batch.continueCursor;
    if (!args.dryRun) {
      const state = { key: "expired-sessions", cursor, cutoff: cursor ? cutoff : 0, epoch };
      if (checkpoint) await ctx.db.patch(checkpoint._id, state);
      else await ctx.db.insert("maintenanceState", state);
      const pageCount = (args.pageCount ?? 0) + 1;
      if (cursor && pageCount < CLEANUP_MAX_PAGES_PER_RUN) {
        await ctx.scheduler.runAfter(0, internal.cleanup.cleanupExpiredSessions, { cursor, cutoff, epoch, pageCount });
      }
      // At the run limit the next cron resumes this cursor, rather than restarting
      // at retained rows. Each run and each individual transaction stay bounded.
    }
    return { deleted, eligible, retained, scanned: batch.page.length, hasMore: !batch.isDone, cursor, cutoff };
  },
});

type CleanupTable = "rateLimits" | "adminLoginAttempts" | "quotes" | "costEventOutbox" | "feedback" | "adminAuditLog";
type ExpiredRows = (ctx: MutationCtx, cutoff: number) => Promise<{ _id: Id<CleanupTable> }[]>;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// Each scan starts at the oldest remaining row. Use the same cutoff across pages.
function cleanup(age: number, select: ExpiredRows, paged: boolean) {
  return internalMutation({
    args: {},
    handler: async ctx => {
      const cutoff = Date.now() - age;
      let deleted = 0;
      let pagesScanned = 0;
      let hasMore: boolean;
      do {
        const rows = await select(ctx, cutoff);
        for (const row of rows) await ctx.db.delete(row._id);
        deleted += rows.length;
        pagesScanned++;
        hasMore = rows.length === CLEANUP_PAGE_SIZE;
      } while (paged && hasMore && pagesScanned < CLEANUP_MAX_PAGES_PER_RUN);
      return paged ? { deleted, pagesScanned, hasMore } : { deleted };
    },
  });
}

export const cleanupStaleRateLimits = cleanup(HOUR, (ctx, cutoff) =>
  ctx.db.query("rateLimits").withIndex("by_windowStart", q => q.lt("windowStart", cutoff)).take(CLEANUP_PAGE_SIZE), true);

export const cleanupAdminLoginAttempts = cleanup(DAY, (ctx, cutoff) =>
  ctx.db.query("adminLoginAttempts").withIndex("by_lastAttempt", q => q.lt("lastAttempt", cutoff)).take(CLEANUP_PAGE_SIZE), true);

export const cleanupUnusedQuotes = cleanup(HOUR, (ctx, cutoff) =>
  ctx.db.query("quotes").withIndex("by_usedAt_expiresAt", q =>
    q.eq("usedAt", undefined).lt("expiresAt", cutoff)).take(CLEANUP_PAGE_SIZE), true);

// Processed rows keep their nextRetryAt. Pending events must survive any age.
export const cleanupProcessedCostEvents = cleanup(7 * DAY, (ctx, cutoff) =>
  ctx.db.query("costEventOutbox").withIndex("by_status_nextRetryAt", q =>
    q.eq("status", "processed").lt("nextRetryAt", cutoff)).take(CLEANUP_PAGE_SIZE), false);

// Retiring feedback bodies leaves the report history in attention items.
export const cleanupOldFeedback = cleanup(365 * DAY, (ctx, cutoff) =>
  ctx.db.query("feedback").withIndex("by_createdAt", q => q.lt("createdAt", cutoff)).take(CLEANUP_PAGE_SIZE), false);

export const cleanupAdminAuditLog = cleanup(365 * DAY, (ctx, cutoff) =>
  ctx.db.query("adminAuditLog").withIndex("by_createdAt", q => q.lt("createdAt", cutoff)).take(CLEANUP_PAGE_SIZE), false);
