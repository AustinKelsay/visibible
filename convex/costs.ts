import { v, type Infer } from "convex/values";
import { action, internalAction, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { internal, components } from "./_generated/api";
import { CostComponent, calculateToolCost } from "neutral-cost";
import { validateServerSecret } from "./_helpers/auth";

const DEFAULT_MARKUP_MULTIPLIER = 1.25;
const CREDIT_USD = 0.01;
const OPENROUTER_PROVIDER_ID = "openrouter";
const IMAGE_GENERATION_TOOL_ID = "image-generation";
const USD_UNIT_TYPE = "usd";
const IMAGE_COST_EVENT_TYPE = "image_generation_cost";
const MAX_OUTBOX_RETRIES = 8;
const BASE_OUTBOX_RETRY_DELAY_MS = 30_000;
const MAX_OUTBOX_RETRY_DELAY_MS = 30 * 60 * 1000;
const costs = new CostComponent(components.neutralCost);
const imageCostEventArgs = {
  sid: v.string(), requestId: v.string(), generationId: v.string(), modelId: v.string(), verseId: v.string(),
  translationId: v.string(), styleProfileId: v.string(), reference: v.string(), aspectRatio: v.string(), resolution: v.string(),
  usedFallbackEstimate: v.boolean(), estimatedCreditsCost: v.number(), estimatedCostUsd: v.number(),
  reservationCreditsCost: v.number(), reservationCostUsd: v.number(), actualCreditsCost: v.number(), actualCostUsd: v.number(),
  openRouterUsageUsd: v.optional(v.number()), durationMs: v.optional(v.number()),
  providerRoute: v.optional(v.union(v.literal("gemini-direct"), v.literal("openrouter"))),
} as const;

const imageCostEventPayloadValidator = v.object(imageCostEventArgs);
type ImageCostEventPayload = Infer<typeof imageCostEventPayloadValidator>;

function toFinitePositive(value: number): number {
  if (!Number.isFinite(value) || value <= 0) throw new Error("Amount must be a finite positive number");
  return value;
}

function computeOutboxRetryDelayMs(attemptCount: number): number {
  const multiplier = Math.pow(2, Math.max(0, attemptCount - 1));
  return Math.min(MAX_OUTBOX_RETRY_DELAY_MS, BASE_OUTBOX_RETRY_DELAY_MS * multiplier);
}

async function persistImageCostEvent(ctx: ActionCtx, args: ImageCostEventPayload) {
  const { sid, generationId, ...fields } = args;
  const usage = args.openRouterUsageUsd;
  const hasProviderUsage = typeof usage === "number" && usage > 0;
  const trackedProviderUsd = hasProviderUsage ? usage : args.actualCostUsd;
  const existingThreadCosts = await ctx.runQuery(components.neutralCost.toolCosts.getToolCostsByThread, { threadId: sid });
  const existingCost = existingThreadCosts.find(
    (entry) =>
      entry.messageId === generationId && entry.providerId === OPENROUTER_PROVIDER_ID && entry.toolId === IMAGE_GENERATION_TOOL_ID
  );
  if (existingCost) {
    return {
      trackedProviderUsd,
      trackedBillableUsd: existingCost.costForUser.amount,
      trackedCredits: Math.max(1, Math.ceil(existingCost.costForUser.amount / CREDIT_USD)),
      costRecordId: existingCost._id,
      alreadyTracked: true,
    };
  }
  const existingPricing = await ctx.runQuery(components.neutralCost.pricing.getToolPricing, {
    providerId: OPENROUTER_PROVIDER_ID,
    toolId: IMAGE_GENERATION_TOOL_ID,
  });
  if (!existingPricing) {
    await ctx.runMutation(components.neutralCost.pricing.upsertToolPricing, {
      providerId: OPENROUTER_PROVIDER_ID,
      providerName: "OpenRouter",
      modelId: IMAGE_GENERATION_TOOL_ID,
      modelName: "Image Generation",
      pricing: { type: "units", unitType: USD_UNIT_TYPE, costPerUnit: 1, currency: "USD" },
    });
  }
  // Old outbox rows can contain retired fields. Forward only current event metadata.
  const metadata = Object.fromEntries(Object.entries(fields).filter(([key]) =>
    Object.prototype.hasOwnProperty.call(imageCostEventArgs, key)));
  const markupMultiplier = hasProviderUsage ? DEFAULT_MARKUP_MULTIPLIER : 1;
  const tracked = await costs.addToolCost(ctx, {
    messageId: generationId,
    userId: sid,
    threadId: sid,
    providerId: OPENROUTER_PROVIDER_ID,
    toolId: IMAGE_GENERATION_TOOL_ID,
    usage: { type: "units", unitType: USD_UNIT_TYPE, units: trackedProviderUsd, metadata },
    markupMultiplier,
  });
  return {
    trackedProviderUsd,
    trackedBillableUsd: tracked.costForUser.amount,
    trackedCredits: Math.max(1, Math.ceil(tracked.costForUser.amount / CREDIT_USD)),
    costRecordId: tracked.costPerToolId,
    alreadyTracked: false,
  };
}

export const quoteUsdCost = action({
  args: { usd: v.number(), markupMultiplier: v.optional(v.number()), minCredits: v.optional(v.number()), serverSecret: v.string() },
  handler: async (_ctx, args) => {
    validateServerSecret(args.serverSecret);
    const providerUsd = toFinitePositive(args.usd);
    const markupMultiplier = args.markupMultiplier ?? DEFAULT_MARKUP_MULTIPLIER;
    const minimumCredits = args.minCredits ?? 1;
    const quoted = calculateToolCost(
      { type: "units", units: providerUsd, unitType: USD_UNIT_TYPE },
      { type: "units", unitType: USD_UNIT_TYPE, costPerUnit: 1, currency: "USD" },
      markupMultiplier);
    const billedUsd = quoted.costForUser.amount;
    const credits = Math.max(minimumCredits, Math.ceil(billedUsd / CREDIT_USD));
    return { providerUsd, billedUsd, credits };
  },
});

export const recordImageCostEvent = action({
  args: {...imageCostEventArgs, serverSecret: v.string() },
  handler: async (ctx, { serverSecret, ...event }) => {
    validateServerSecret(serverSecret);
    return persistImageCostEvent(ctx, event);
  },
});

export const enqueueImageCostEventOutbox = action({
  args: { ...imageCostEventArgs, enqueueReason: v.optional(v.string()), serverSecret: v.string() },
  handler: async (ctx, { serverSecret, enqueueReason, ...payload }) => {
    validateServerSecret(serverSecret);
    await ctx.runMutation(internal.costs.enqueueImageCostEventOutboxInternal, { payload, lastError: enqueueReason });
    return { enqueued: true };
  },
});

export const enqueueImageCostEventOutboxInternal = internalMutation({
  args: { payload: imageCostEventPayloadValidator, lastError: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    return ctx.db.insert("costEventOutbox", {
      eventType: IMAGE_COST_EVENT_TYPE, payload: args.payload, status: "pending", attemptCount: 0, nextRetryAt: now,
      lastError: args.lastError, createdAt: now, updatedAt: now,
    });
  },
});

export const getPendingImageCostEventsInternal = internalQuery({
  args: { now: v.number(), limit: v.number() },
  handler: async (ctx, args) => {
    return ctx.db.query("costEventOutbox").withIndex("by_status_nextRetryAt", (q) =>
      q.eq("status", "pending").lte("nextRetryAt", args.now)
    ).take(args.limit);
  },
});

export const markImageCostEventSuccessInternal = internalMutation({
  args: { outboxId: v.id("costEventOutbox") },
  handler: async (ctx, args) => {
    const now = Date.now();
    await ctx.db.patch(args.outboxId, { status: "processed", processedAt: now, updatedAt: now, lastError: undefined });
  },
});

export const markImageCostEventFailureInternal = internalMutation({
  args: { outboxId: v.id("costEventOutbox"), error: v.string() },
  handler: async (ctx, args) => {
    const event = await ctx.db.get(args.outboxId);
    if (!event) return;
    const attemptCount = event.attemptCount + 1;
    const exhausted = attemptCount >= MAX_OUTBOX_RETRIES;
    const now = Date.now();
    await ctx.db.patch(args.outboxId, {
      status: exhausted ? "failed" : "pending", attemptCount, lastError: args.error.slice(0, 500),
      nextRetryAt: exhausted ? event.nextRetryAt : now + computeOutboxRetryDelayMs(attemptCount),
      updatedAt: now,
    });
  },
});

export const processCostEventOutboxBatch = internalAction({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ scanned: number; processed: number; failed: number; skipped: number }> => {
    const limit = Math.min(50, Math.max(1, args.limit ?? 20));
    const pendingEvents = await ctx.runQuery(internal.costs.getPendingImageCostEventsInternal, { now: Date.now(), limit });
    let processed = 0;
    let failed = 0;
    let skipped = 0;
    for (const event of pendingEvents) {
      try {
        const result = await persistImageCostEvent(ctx, event.payload as ImageCostEventPayload);
        await ctx.runMutation(internal.costs.markImageCostEventSuccessInternal, { outboxId: event._id });
        if (result.alreadyTracked) {
          skipped += 1;
        } else {
          processed += 1;
        }
      } catch (error) {
        await ctx.runMutation(internal.costs.markImageCostEventFailureInternal, {
          outboxId: event._id,
          error: error instanceof Error ? error.message : String(error),
        });
        failed += 1;
      }
    }
    return { scanned: pendingEvents.length, processed, failed, skipped };
  },
});
