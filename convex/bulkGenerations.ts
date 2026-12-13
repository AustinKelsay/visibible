import { authenticatedGuest, requireGuestOwner } from "./guestAuth";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { validateServerSecret } from "./_helpers/auth";
import { bulkItemRequestId } from "./_helpers/bulkRequestId";

import { bulkGenerationScopeTypeValidator, bulkGenerationVerseStatusValidator, engineValidator } from "./schema";
export const DEFAULT_BULK_ART_STYLE = "classical";
const BULK_VERSE_INSERT_CHUNK_SIZE = 300;
/** Convex caps one argument array at 8,192; reject rather than fail mid-write. */
const MAX_BULK_VERSES = 8_192;
const DEFAULT_BULK_VERSE_QUERY_LIMIT = 100;
const BULK_GENERATION_AUTH_ERROR = "Unauthorized bulk generation access.";
type BulkGenerationCtx = QueryCtx | MutationCtx;

async function requireOwnedBulkGeneration(ctx: BulkGenerationCtx, sid: string, bulkGenerationId: Id<"bulkGenerations">) {
  await requireGuestOwner(ctx, sid);
  const bulkGeneration = await ctx.db.get(bulkGenerationId);
  if (!bulkGeneration || bulkGeneration.sid !== sid) throw new Error(BULK_GENERATION_AUTH_ERROR);
  return bulkGeneration;
}

async function currentJob(ctx: QueryCtx, sid: string) {
  for (const status of ["active", "paused"] as const) {
    const job = await ctx.db.query("bulkGenerations")
      .withIndex("by_sid_status", q => q.eq("sid", sid).eq("status", status)).first();
    if (job) return job;
  }
  return null;
}

export const create = mutation({
  args: {
    sid: v.string(), scopeType: bulkGenerationScopeTypeValidator, scopeLabel: v.string(), startVerseId: v.string(),
    estimatedTotalCredits: v.number(), modelId: v.string(), aspectRatio: v.string(), resolution: v.string(),
    translation: v.string(), artStyleId: v.optional(v.string()),
    verses: v.array(v.object({ verseId: v.string(), reference: v.string(), order: v.number() })),
  },
  handler: async (ctx, args) => {
    await requireGuestOwner(ctx, args.sid);
    if (args.verses.length === 0) throw new Error("A bulk job needs at least one verse");
    if (args.verses.length > MAX_BULK_VERSES) throw new Error(`A bulk job holds at most ${MAX_BULK_VERSES} verses; split it`);
    const artStyleId = args.artStyleId ?? DEFAULT_BULK_ART_STYLE;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(artStyleId)) throw new Error("Invalid art style id");
    const existing = await currentJob(ctx, args.sid);
    if (existing) {
      const { _id, status, totalVerses, completedCount, failedCount, skippedCount, totalCreditsUsed } = existing;
      return { bulkId: _id, created: false, status, totalVerses, completedCount, failedCount, skippedCount, totalCreditsUsed };
    }
    const { verses, ...settings } = args;
    const now = Date.now();
    const counts = { totalVerses: verses.length, completedCount: 0, failedCount: 0, skippedCount: 0, totalCreditsUsed: 0 };
    const bulkId = await ctx.db.insert("bulkGenerations", {
      ...settings, ...counts, artStyleId, status: "active", createdAt: now, updatedAt: now,
    });
    for (let start = 0; start < verses.length; start += BULK_VERSE_INSERT_CHUNK_SIZE) {
      const chunk = verses.slice(start, start + BULK_VERSE_INSERT_CHUNK_SIZE);
      await Promise.all(chunk.map(verse => ctx.db.insert("bulkGenerationVerses", {
        ...verse, bulkGenerationId: bulkId, status: "queued", updatedAt: now,
      })));
    }
    return { bulkId, created: true, status: "active" as const, ...counts };
  },
});

export const getActive = query({
  args: { sid: v.string() },
  handler: async (ctx, args) => {
    if ((await authenticatedGuest(ctx))?.sid !== args.sid) return null;
    return currentJob(ctx, args.sid);
  },
});

export const get = query({
  args: { id: v.id("bulkGenerations"), sid: v.string() },
  handler: async (ctx, args) => {
    if ((await authenticatedGuest(ctx))?.sid !== args.sid) return null;
    const job = await ctx.db.get(args.id);
    return job?.sid === args.sid ? job : null;
  },
});

export const getVerses = query({
  args: {
    sid: v.string(), bulkGenerationId: v.id("bulkGenerations"), limit: v.optional(v.number()),
    offset: v.optional(v.number()), fromOrder: v.optional(v.number()),
  },
  handler: async (ctx, { sid, bulkGenerationId, limit, offset, fromOrder }) => {
    if ((await authenticatedGuest(ctx))?.sid !== sid) return [];
    const job = await ctx.db.get(bulkGenerationId);
    if (!job || job.sid !== sid) return [];
    const size = DEFAULT_BULK_VERSE_QUERY_LIMIT;
    const count = limit !== undefined && Number.isFinite(limit) ? Math.min(size, Math.max(1, Math.floor(limit))) : size;
    const skip = offset !== undefined && Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
    if (skip >= job.totalVerses) return [];
    // Legacy callers count from the start. The runner seeks to the last order
    // and skips just the rows it has already seen at that order.
    const rows = await ctx.db.query("bulkGenerationVerses").withIndex("by_bulk_order", q => {
      const jobRows = q.eq("bulkGenerationId", bulkGenerationId);
      return fromOrder === undefined ? jobRows : jobRows.gte("order", fromOrder);
    }).take(skip + count);
    return rows.slice(skip);
  },
});

const VERSE_STATUS_MAX_VERSES = 200;

// Where each of the given verses (one chapter's wall in Contents) stands in the guest's job: one indexed lookup per verse, so
// a long job is never scanned.
export const getVerseStatuses = query({
  args: { sid: v.string(), bulkGenerationId: v.id("bulkGenerations"), verseIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    if (args.verseIds.length > VERSE_STATUS_MAX_VERSES) throw new Error(`verseIds can hold at most ${VERSE_STATUS_MAX_VERSES} items`);
    if ((await authenticatedGuest(ctx))?.sid !== args.sid) return [];
    if ((await ctx.db.get(args.bulkGenerationId))?.sid !== args.sid) return [];
    const rows = await Promise.all(args.verseIds.map((verseId) => ctx.db.query("bulkGenerationVerses")
      .withIndex("by_bulk_verse", (q) => q.eq("bulkGenerationId", args.bulkGenerationId).eq("verseId", verseId)).first()));
    return rows.flatMap((row) => (row ? [{ verseId: row.verseId, status: row.status }] : []));
  },
});

export const updateVerseStatus = mutation({
  args: {
    sid: v.string(), bulkGenerationId: v.id("bulkGenerations"), verseId: v.string(), status: bulkGenerationVerseStatusValidator,
    expectedCurrentStatus: v.optional(bulkGenerationVerseStatusValidator),
    creditsCost: v.optional(v.number()), error: v.optional(v.string()), spentRequest: v.optional(v.boolean()),
    claim: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const bulkGeneration = await requireOwnedBulkGeneration(ctx, args.sid, args.bulkGenerationId);
    const verse = await ctx.db.query("bulkGenerationVerses").withIndex("by_bulk_verse", (q) =>
      q.eq("bulkGenerationId", args.bulkGenerationId).eq("verseId", args.verseId)
    ).unique();
    if (!verse) return { updated: false };
    // Another tab may have reconciled and claimed this item since the writer's claim (#552).
    if (args.claim !== undefined && (verse.claim ?? 0) !== args.claim) return { updated: false };
    if (args.expectedCurrentStatus !== undefined && verse.status !== args.expectedCurrentStatus) return { updated: false };
    const isClaim = verse.status === "queued" && args.status === "generating";
    if (isClaim && (bulkGeneration.status === "paused" || bulkGeneration.status === "cancelled")) return { updated: false };
    // Terminal rows can receive metadata, but cannot change outcomes.
    if (verse.status !== "queued" && verse.status !== "generating" && verse.status !== args.status) return { updated: false };
    if (args.spentRequest && !(verse.status === "generating" && args.status === "queued")) return { updated: false };
    const patch: Partial<Doc<"bulkGenerationVerses">> = { status: args.status, updatedAt: Date.now() };
    if (args.creditsCost !== undefined) patch.creditsCost = args.creditsCost;
    if (args.error !== undefined) patch.error = args.error;
    // Only a request that ended failed is spent. One still accepted (its failure was not recorded) keeps the item's
    // id, so the next submission replays it rather than starting a second attempt beside it.
    if (args.spentRequest && (await requestStateFor(ctx, bulkGeneration, verse)).state === "failed") {
      patch.attempt = (verse.attempt ?? 0) + 1;
    }
    if (isClaim) patch.claim = (verse.claim ?? 0) + 1;
    await ctx.db.patch(verse._id, patch);
    if (isClaim) return { updated: true, claim: patch.claim };
    // A requeue that marks its request spent says which attempt the verse now has, so the tab holding it sends it
    // next under that id rather than replaying the recorded failure.
    if (args.spentRequest) return { updated: true, attempt: patch.attempt ?? verse.attempt ?? 0 };
    return { updated: true };
  },
});

export const updateProgress = mutation({
  args: {
    sid: v.string(), id: v.id("bulkGenerations"), completedCount: v.number(), failedCount: v.number(), skippedCount: v.number(),
    totalCreditsUsed: v.number(),
  },
  handler: async (ctx, args) => {
    const bulk = await requireOwnedBulkGeneration(ctx, args.sid, args.id);
    const completedCount = Math.max(bulk.completedCount, args.completedCount);
    const failedCount = Math.max(bulk.failedCount, args.failedCount);
    const skippedCount = Math.max(bulk.skippedCount, args.skippedCount);
    const totalCreditsUsed = Math.max(bulk.totalCreditsUsed, args.totalCreditsUsed);
    const isComplete = completedCount + failedCount + skippedCount >= bulk.totalVerses;
    const shouldComplete = isComplete && bulk.status !== "cancelled" && bulk.status !== "completed";
    await ctx.db.patch(args.id, {
      completedCount, failedCount, skippedCount, totalCreditsUsed, updatedAt: Date.now(),
      ...(shouldComplete ? { status: "completed", completedAt: Date.now() } : {}),
    });
  },
});

export const pause = mutation({
  args: {
    id: v.id("bulkGenerations"), sid: v.string(),
    // Why the coordinator paused it, shown to the reader: e.g. engine_unavailable, style_unavailable, preparing, in_flight,
    // credits, rate_limited, daily_limit, images_unavailable.
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const bulk = await requireOwnedBulkGeneration(ctx, args.sid, args.id);
    // The reader may have paused while a request was out; the reason it then came back with still says why.
    if (bulk.status !== "active" && !(bulk.status === "paused" && args.reason)) return { updated: false };
    await ctx.db.patch(args.id, { status: "paused", pausedReason: args.reason, updatedAt: Date.now() });
    return { updated: true };
  },
});

export const resume = mutation({
  args: { id: v.id("bulkGenerations"), sid: v.string() },
  handler: async (ctx, args) => {
    const bulk = await requireOwnedBulkGeneration(ctx, args.sid, args.id);
    if (bulk.status !== "paused") return { updated: false };
    await ctx.db.patch(args.id, { status: "active", pausedReason: undefined, updatedAt: Date.now() });
    return { updated: true };
  },
});

export const cancel = mutation({
  args: { id: v.id("bulkGenerations"), sid: v.string() },
  handler: async (ctx, args) => {
    const bulk = await requireOwnedBulkGeneration(ctx, args.sid, args.id);
    if (bulk.status !== "active" && bulk.status !== "paused") return { updated: false };
    await ctx.db.patch(args.id, { status: "cancelled", updatedAt: Date.now(), completedAt: Date.now() });
    return { updated: true };
  },
});

// Engine binding and recovery (#178)

// Bind the job to the engine its first admitted item was accepted with. Later items are submitted with that engine as their
// expected binding, so a switched rollout can never reinterpret the job.
export const bindEngine = mutation({
  args: { sid: v.string(), id: v.id("bulkGenerations"), engine: engineValidator },
  handler: async (ctx, args) => {
    const bulk = await requireOwnedBulkGeneration(ctx, args.sid, args.id);
    if (bulk.engine === args.engine) return { bound: true, changed: false };
    if (bulk.engine) throw new Error(`Bulk job is bound to the ${bulk.engine} engine; an item accepted on ${args.engine} cannot belong to it`);
    await ctx.db.patch(args.id, { engine: args.engine, updatedAt: Date.now() });
    return { bound: true, changed: true };
  },
});

type RequestState = "unstarted" | "accepted" | "succeeded" | "failed";

/** What the authoritative request record says about one item; absent means nothing was ever admitted. */
async function requestStateFor(ctx: BulkGenerationCtx, bulk: Doc<"bulkGenerations">, item: Pick<Doc<"bulkGenerationVerses">, "order" | "attempt">) {
  const request = await ctx.db.query("imageGenerationRequests").withIndex("by_requestId", (q) => q.eq("requestId", bulkItemRequestId(bulk._id, item.order, item.attempt))).first();
  if (!request || request.sid !== bulk.sid) return { state: "unstarted" as RequestState, request: null };
  if (request.status === "succeeded") return { state: "succeeded" as RequestState, request };
  if (request.status === "failed") return { state: "failed" as RequestState, request };
  return { state: "accepted" as RequestState, request };
}

// After a browser interruption: settle items left "generating" from their request records. A succeeded request completes the
// item with its charged credits, a failed one fails it, an accepted-but-unfinished or never-admitted one goes back to the
// queue, where the stable request id makes the next submission a replay rather than a second paid attempt.
export const reconcileInterrupted = mutation({
  args: { sid: v.string(), id: v.id("bulkGenerations") },
  handler: async (ctx, args) => {
    const bulk = await requireOwnedBulkGeneration(ctx, args.sid, args.id);
    const generating = await ctx.db.query("bulkGenerationVerses").withIndex("by_bulk_status", (q) => q.eq("bulkGenerationId", args.id).eq("status", "generating")).collect();
    const counts = { completed: 0, failed: 0, requeued: 0 };
    let creditsDelta = 0;
    let boundEngine = bulk.engine;
    const now = Date.now();
    for (const item of generating) {
      const { state, request } = await requestStateFor(ctx, bulk, item);
      if (state === "succeeded") {
        // The browser may have gone before it could bind the job: the accepted request's engine binds it now.
        boundEngine ??= request?.engine ?? "legacy";
        const creditsCost = request?.actualCreditsCost ?? 0;
        await ctx.db.patch(item._id, { status: "completed", creditsCost, updatedAt: now });
        counts.completed++;
        creditsDelta += creditsCost;
      } else if (state === "failed") {
        await ctx.db.patch(item._id, { status: "failed", error: request?.error ?? "Failed before the browser returned", updatedAt: now });
        counts.failed++;
      } else {
        await ctx.db.patch(item._id, { status: "queued", updatedAt: now });
        counts.requeued++;
      }
    }
    if (counts.completed || counts.failed) {
      const completedCount = bulk.completedCount + counts.completed;
      const failedCount = bulk.failedCount + counts.failed;
      const isComplete = completedCount + failedCount + bulk.skippedCount >= bulk.totalVerses && bulk.status !== "cancelled";
      await ctx.db.patch(args.id, {
        engine: boundEngine, completedCount, failedCount, totalCreditsUsed: bulk.totalCreditsUsed + creditsDelta, updatedAt: now,
        ...(isComplete ? { status: "completed", completedAt: now } : {}),
      });
    }
    return counts;
  },
});

// Release counts over every active or paused job: items never admitted (unstarted), items with an accepted request that has
// not ended (accepted, never counted as unstarted), and settled items, per engine. Generic jobs that are paused because the
// engine is unavailable are reported so rollback can confirm nothing of theirs is still starting.
export const countItems = query({
  args: { serverSecret: v.string() },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const empty = () => ({ jobs: 0, unstarted: 0, accepted: 0, succeeded: 0, failed: 0 });
    const byEngine: Record<string, ReturnType<typeof empty>> = { legacy: empty(), generic: empty(), unbound: empty() };
    let pausedForEngine = 0;
    for (const status of ["active", "paused"] as const) {
      const jobs = await ctx.db.query("bulkGenerations").withIndex("by_status", (q) => q.eq("status", status)).collect();
      for (const job of jobs) {
        const bucket = byEngine[job.engine ?? "unbound"];
        bucket.jobs++;
        if (job.pausedReason === "engine_unavailable") pausedForEngine++;
        for (const itemStatus of ["queued", "generating"] as const) {
          const items = await ctx.db.query("bulkGenerationVerses").withIndex("by_bulk_status", (q) => q.eq("bulkGenerationId", job._id).eq("status", itemStatus)).collect();
          for (const item of items) {
            const { state } = await requestStateFor(ctx, job, item);
            bucket[state]++;
          }
        }
      }
    }
    return { byEngine, pausedForEngine };
  },
});
