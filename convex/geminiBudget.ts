// Direct Google Gemini monthly image budget & error-cooldown tracking.
// Convex runs each mutation as a serializable transaction, so concurrent image requests
// cannot overshoot the monthly credit cap.
import { v } from "convex/values";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { validateServerSecret } from "./_helpers/auth";

const MAX_COOLDOWN_MS = 15 * 60 * 1000;
const CLEANUP_BATCH = 500;
const RESERVATION_RETENTION_MS = 35 * 24 * 60 * 60 * 1000;

const utcMonth = (now: number) => new Date(now).toISOString().slice(0, 7);
const roundUsd = (usd: number) => Math.max(0, Math.round(usd * 1e9) / 1e9);

async function budgetRow(ctx: QueryCtx, period: string) {
  return ctx.db.query("directGeminiBudget").withIndex("by_period", (q) => q.eq("period", period)).unique();
}

function assertPositiveFinite(value: number, label: string) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be a positive finite number`);
  }
}

async function applyDelta(
  ctx: MutationCtx,
  row: Doc<"directGeminiBudget"> | null,
  period: string,
  usdDelta: number,
  imagesDelta: number,
  now: number,
  cooldown?: { until: number; reason?: string },
) {
  if (!row) {
    const spentUsd = roundUsd(usdDelta);
    await ctx.db.insert("directGeminiBudget", {
      period,
      spentUsd,
      images: Math.max(0, imagesDelta),
      ...(cooldown ? { cooldownUntil: cooldown.until, ...(cooldown.reason ? { lastFallbackReason: cooldown.reason } : {}) } : {}),
      updatedAt: now,
    });
    return spentUsd;
  }
  const spentUsd = roundUsd(row.spentUsd + usdDelta);
  await ctx.db.patch(row._id, {
    spentUsd,
    images: Math.max(0, row.images + imagesDelta),
    ...(cooldown
      ? {
          cooldownUntil: Math.max(row.cooldownUntil ?? 0, cooldown.until),
          ...(cooldown.reason ? { lastFallbackReason: cooldown.reason } : {}),
        }
      : {}),
    updatedAt: now,
  });
  return spentUsd;
}

export const reserve = mutation({
  args: {
    generationId: v.string(),
    estimatedCostUsd: v.number(),
    monthlyBudgetUsd: v.number(),
    serverSecret: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<
    | { allowed: true; month: string; remainingUsd: number }
    | { allowed: false; reason: "cooldown"; cooldownUntil: number }
    | { allowed: false; reason: "budget"; monthSpentUsd: number }
  > => {
    validateServerSecret(args.serverSecret);
    assertPositiveFinite(args.estimatedCostUsd, "estimatedCostUsd");
    assertPositiveFinite(args.monthlyBudgetUsd, "monthlyBudgetUsd");

    const now = Date.now();
    const month = utcMonth(now);
    const existing = await ctx.db
      .query("directGeminiReservations")
      .withIndex("by_generationId", (q) => q.eq("generationId", args.generationId))
      .unique();
    const row = await budgetRow(ctx, existing ? existing.month : month);
    const currentSpent = row?.spentUsd ?? 0;

    if (existing) {
      return {
        allowed: true,
        month: existing.month,
        remainingUsd: roundUsd(args.monthlyBudgetUsd - currentSpent),
      };
    }

    if (row?.cooldownUntil && row.cooldownUntil > now) {
      return { allowed: false, reason: "cooldown", cooldownUntil: row.cooldownUntil };
    }

    if (roundUsd(currentSpent + args.estimatedCostUsd) > args.monthlyBudgetUsd + 1e-9) {
      return { allowed: false, reason: "budget", monthSpentUsd: currentSpent };
    }

    const nextSpent = await applyDelta(ctx, row, month, args.estimatedCostUsd, 1, now);
    await ctx.db.insert("directGeminiReservations", {
      generationId: args.generationId,
      month,
      reservedUsd: args.estimatedCostUsd,
      status: "reserved",
      createdAt: now,
    });
    return {
      allowed: true,
      month,
      remainingUsd: roundUsd(args.monthlyBudgetUsd - nextSpent),
    };
  },
});

export const settle = mutation({
  args: {
    generationId: v.string(),
    outcome: v.union(v.literal("settled"), v.literal("returned")),
    costUsd: v.optional(v.number()),
    cooldownMs: v.optional(v.number()),
    fallbackReason: v.optional(v.string()),
    serverSecret: v.string(),
  },
  handler: async (ctx, args): Promise<{ settled: boolean; monthSpentUsd: number }> => {
    validateServerSecret(args.serverSecret);
    const reservation = await ctx.db
      .query("directGeminiReservations")
      .withIndex("by_generationId", (q) => q.eq("generationId", args.generationId))
      .unique();
    if (!reservation) return { settled: false, monthSpentUsd: 0 };

    const row = await budgetRow(ctx, reservation.month);
    if (reservation.status !== "reserved") {
      return { settled: false, monthSpentUsd: row?.spentUsd ?? 0 };
    }

    const now = Date.now();
    const knownCost = typeof args.costUsd === "number" && Number.isFinite(args.costUsd) && args.costUsd >= 0;
    const usdDelta = args.outcome === "returned"
      ? -reservation.reservedUsd
      : knownCost
        ? args.costUsd! - reservation.reservedUsd
        : 0;
    const imagesDelta = args.outcome === "returned" ? -1 : 0;

    const clampedCooldownMs =
      args.outcome === "returned" && typeof args.cooldownMs === "number" && Number.isFinite(args.cooldownMs) && args.cooldownMs > 0
        ? Math.min(MAX_COOLDOWN_MS, Math.round(args.cooldownMs))
        : 0;
    const cooldown = clampedCooldownMs > 0
      ? { until: now + clampedCooldownMs, reason: args.fallbackReason?.slice(0, 120) }
      : undefined;

    const monthSpentUsd = await applyDelta(ctx, row, reservation.month, usdDelta, imagesDelta, now, cooldown);
    await ctx.db.patch(reservation._id, {
      status: args.outcome,
      ...(args.outcome === "settled" ? { costUsd: knownCost ? args.costUsd : reservation.reservedUsd } : {}),
    });
    return { settled: true, monthSpentUsd };
  },
});

export const report = query({
  args: { month: v.optional(v.string()), serverSecret: v.string() },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const month = args.month ?? utcMonth(Date.now());
    const row = await budgetRow(ctx, month);
    return {
      month,
      spentUsd: row?.spentUsd ?? 0,
      images: row?.images ?? 0,
      cooldownUntil: row?.cooldownUntil ?? null,
      lastFallbackReason: row?.lastFallbackReason ?? null,
    };
  },
});

export const cleanup = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - RESERVATION_RETENTION_MS;
    const rows = await ctx.db
      .query("directGeminiReservations")
      .withIndex("by_createdAt", (q) => q.lt("createdAt", cutoff))
      .take(CLEANUP_BATCH);
    for (const row of rows) await ctx.db.delete(row._id);
    return { reservations: rows.length };
  },
});
