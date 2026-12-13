import { sessionBySid } from "./_helpers/session";
import type { Doc } from "./_generated/dataModel";
import { closePendingHolds } from "./_helpers/pendingHolds";
import { authenticatedGuest } from "./guestAuth";
import type { MutationCtx } from "./_generated/server";
import { action, internalMutation, mutation, query } from "./_generated/server";
import { v, type ObjectType } from "convex/values";
import { internal } from "./_generated/api";
import { timingSafeCompare, validateServerSecret } from "./_helpers/auth";
import { MICRO_CREDITS_PER_CREDIT } from "../src/lib/token-pricing";

// Default daily spending limit per session (in USD)
// This prevents API cost abuse by capping how much a single session can spend per day
export const DEFAULT_DAILY_SPEND_LIMIT_USD = 5.0;

// Session TTL: 90 days from last activity
export const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
// Admin tier lasts this long after an admin login. Guest sessions live far longer (src/lib/session.ts), and owner
// access must not ride along with them.
export const ADMIN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const ADMIN_EXPIRY_BATCH = 100;
const DEFAULT_STALE_RESERVATION_AGE_MS = 30 * 60 * 1000;
const DEFAULT_STALE_RESERVATION_BATCH_LIMIT = 50;
const MAX_STALE_RESERVATION_BATCH_LIMIT = 200;
type ReconcileCandidateContext = {
  sid: string; generationId?: string; candidateCreatedAt: number;
  phase:
    "candidate" | "load_ledger" | "load_session" | "patch_session" | "insert_refund";
  reservedAmount?: number; sessionId?: string;
};

function redactIdentifier(value: string | undefined): string | undefined {
  if (!value) return value;
  if (value.length <= 8) return `${value.slice(0, 2)}...${value.slice(-2)}`;
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function sanitizeCandidateContext(context: ReconcileCandidateContext | null
): (Omit<ReconcileCandidateContext, "sid" | "generationId" | "sessionId"> & {
  sid?: string; generationId?: string; sessionId?: string;
}) | null {
  if (!context) return null;
  return {
    ...context, sid: redactIdentifier(context.sid), generationId: redactIdentifier(context.generationId),
    sessionId: redactIdentifier(context.sessionId),
  };
}

function resolveTier(currentTier: string): "paid" | "admin" {
  if (currentTier === "admin") return "admin";
  return "paid"; // All non-admin users are "paid" tier
}

function getUtcDayStart(timestamp: number = Date.now()): number {
  const date = new Date(timestamp);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

// Check if the daily spend limit has been exceeded and update tracking. Returns { allowed: true } if spend is within limit, or
// { allowed: false, ... } with details.
function checkDailySpendLimit(
  session: { tier: string; dailySpendUsd?: number; dailySpendLimitUsd?: number; lastDayReset?: number; },
  costUsd: number): { allowed: boolean; currentSpend: number; limit: number; resetNeeded: boolean; remaining?: number; } {
  // Admin bypasses daily spend limit
  if (session.tier === "admin") return { allowed: true, currentSpend: 0, limit: Infinity, resetNeeded: false };
  const todayStart = getUtcDayStart();
  const lastReset = session.lastDayReset ?? 0;
  const resetNeeded = lastReset < todayStart;
  const currentSpend = resetNeeded ? 0 : (session.dailySpendUsd ?? 0);
  const limit = session.dailySpendLimitUsd ?? DEFAULT_DAILY_SPEND_LIMIT_USD;
  const newSpend = currentSpend + costUsd;
  if (newSpend > limit) return { allowed: false, currentSpend, limit, resetNeeded, remaining: Math.max(0, limit - currentSpend) };
  return { allowed: true, currentSpend, limit, resetNeeded };
}

export function validatePositiveAmount(amount: number): void {
  if (amount <= 0 || !Number.isFinite(amount)) throw new Error(`Amount must be a positive number, received: ${amount}`);
}

export type GenerationSettlementState = "none" | "reserved" | "released" | "charged";
type GenerationLedgerEntry = { reason: string; delta: number; createdAt?: number; costUsd?: number; };

// The session stores one admission-day bucket. Late completion must not adjust
// a newer bucket. Missing timestamps retain compatibility with legacy callers.
function reservationMatchesSpendDay(entries: GenerationLedgerEntry[], lastDayReset: number | undefined): boolean {
  if (lastDayReset === undefined) return true;
  return entries.filter(entry => entry.reason === "reservation").every(entry =>
    entry.createdAt === undefined || getUtcDayStart(entry.createdAt) === getUtcDayStart(lastDayReset));
}

export interface GenerationSettlementSummary {
  state: GenerationSettlementState; hasReservation: boolean; hasGeneration: boolean; hasRefund: boolean;
  reservationEntries: GenerationLedgerEntry[]; reservedAmount: number; reservationCostUsd: number;
}

export function summarizeGenerationSettlement(entries: GenerationLedgerEntry[]): GenerationSettlementSummary {
  const reservationEntries = entries.filter((entry) => entry.reason === "reservation");
  const hasReservation = reservationEntries.length > 0;
  const hasGeneration = entries.some((entry) => entry.reason === "generation");
  const hasRefund = entries.some((entry) => entry.reason === "refund");
  const reservedAmount = reservationEntries.reduce((sum, entry) => sum + Math.abs(entry.delta), 0);
  const reservationCostUsd = reservationEntries.reduce((sum, entry) => sum + (entry.costUsd ?? 0), 0);
  const state: GenerationSettlementState = hasGeneration ? "charged" : hasRefund ? "released" : hasReservation ? "reserved" : "none";
  return { state, hasReservation, hasGeneration, hasRefund, reservationEntries, reservedAmount, reservationCostUsd };
}

type ReservedChargeComputationArgs = {
  currentCredits: number; currentDailySpendUsd: number; reservedAmount: number; reservationCostUsd: number; chargeAmount: number;
  chargeCostUsd?: number;
};

export type ReservedChargeComputationResult =
  | { mode: "refund_excess"; newBalance: number; refunded: number; newDailySpendUsd: number; generationCostUsd?: number; }
  | { mode: "shortfall"; newBalance: number; shortfall: number; generationCostUsd: number; }
  | { mode: "charge_additional"; newBalance: number; additionalCharged: number; newDailySpendUsd: number; generationCostUsd?: number; }
  | { mode: "exact"; newBalance: number; dailySpendChanged: boolean; newDailySpendUsd: number; generationCostUsd?: number; };

export function computeReservedChargeOutcome(args: ReservedChargeComputationArgs): ReservedChargeComputationResult {
  const { currentCredits, currentDailySpendUsd, reservedAmount, reservationCostUsd, chargeAmount, chargeCostUsd } = args;
  const difference = reservedAmount - chargeAmount;
  const costChange = (chargeCostUsd ?? 0) - reservationCostUsd;
  if (difference < 0 && currentCredits < -difference) {
    return { mode: "shortfall", newBalance: currentCredits, shortfall: -difference, generationCostUsd: reservationCostUsd };
  }
  const balance = { newBalance: currentCredits + difference, generationCostUsd: chargeCostUsd };
  // An additional debit never reduces the spend already attributed to the hold.
  if (difference < 0) {
    return {
      ...balance, mode: "charge_additional", additionalCharged: -difference,
      newDailySpendUsd: currentDailySpendUsd + Math.max(0, costChange),
    };
  }
  const newDailySpendUsd = Math.max(0, currentDailySpendUsd + costChange);
  if (difference > 0) return { ...balance, mode: "refund_excess", refunded: difference, newDailySpendUsd };
  return { ...balance, mode: "exact", dailySpendChanged: costChange !== 0, newDailySpendUsd };
}

export const getSession = query({
  args: { sid: v.string(), serverSecret: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (args.serverSecret !== undefined) validateServerSecret(args.serverSecret);
    else if ((await authenticatedGuest(ctx))?.sid !== args.sid) return null;
    const session = await sessionBySid(ctx, args.sid).first();
    if (!session || session.revokedAt !== undefined) return null;
    const todayStart = getUtcDayStart();
    const lastReset = session.lastDayReset ?? 0;
    const dailySpendUsd = lastReset < todayStart ? 0 : (session.dailySpendUsd ?? 0);
    return {
      sid: session.sid, tier: session.tier, credits: session.credits, createdAt: session.createdAt, lastSeenAt: session.lastSeenAt,
      dailySpendUsd,
      dailySpendLimitUsd:
        session.dailySpendLimitUsd ?? DEFAULT_DAILY_SPEND_LIMIT_USD,
    };
  },
});

export const createSession = mutation({
  args: { sid: v.string(), ipHash: v.optional(v.string()), serverSecret: v.string() },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const now = Date.now();
    const existing = await sessionBySid(ctx, args.sid).first();
    if (existing) return { sid: existing.sid, tier: existing.tier, credits: existing.credits };
    await ctx.db.insert("sessions", {
      sid: args.sid, tier: "paid", credits: 0, createdAt: now, lastSeenAt: now,
      lastIpHash: args.ipHash, expiresAt: now + SESSION_TTL_MS,
    });
    return { sid: args.sid, tier: "paid", credits: 0 };
  },
});

export const updateLastSeen = mutation({
  args: { sid: v.string(), serverSecret: v.string() },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const session = await sessionBySid(ctx, args.sid).first();
    if (session) {
      const now = Date.now();
      await ctx.db.patch(session._id, { lastSeenAt: now, expiresAt: now + SESSION_TTL_MS });
    }
  },
});

/** Internal mutation to reconcile stale reservation-only generations. */
export const reconcileStaleReservations = internalMutation({
  args: { maxAgeMs: v.optional(v.number()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const maxAgeMs =
      Number.isFinite(args.maxAgeMs) && (args.maxAgeMs ?? 0) > 0 ? (args.maxAgeMs as number) : DEFAULT_STALE_RESERVATION_AGE_MS;
    const requestedLimit =
      Number.isFinite(args.limit) && (args.limit ?? 0) > 0 ? Math.floor(args.limit as number) : DEFAULT_STALE_RESERVATION_BATCH_LIMIT;
    const limit = Math.min(Math.max(1, requestedLimit), MAX_STALE_RESERVATION_BATCH_LIMIT);
    const cutoff = now - maxAgeMs;
    const seen = new Set<string>();
    let scanned = 0;
    let released = 0;
    let skippedSettled = 0;
    let skippedMissingSession = 0;
    let skippedNoGenerationId = 0;
    let duplicateCandidates = 0;
    let totalRefundedCredits = 0;
    let lastCandidateContext: ReconcileCandidateContext | null = null;
    // Merge marked and pre-migration holds in the original newest-first order. Only a
    // ledger check can authorize a refund. Closed reservations never enter either range.
    const holds = (pending: true | undefined) => ctx.db.query("creditLedger")
      .withIndex("by_reason_pending_createdAt", q => q.eq("reason", "reservation").eq("pendingReservation", pending).lt("createdAt", cutoff))
      .order("desc")[Symbol.asyncIterator]();
    const current = holds(true);
    const legacy = holds(undefined);
    const read = async (rows: typeof current) => {
      const row = await rows.next();
      if (row.done) return null;
      scanned++;
      return row.value;
    };
    async function* candidates() {
      let [a, b] = await Promise.all([read(current), read(legacy)]);
      while (a || b) {
        if (a && (!b || a.createdAt > b.createdAt || (a.createdAt === b.createdAt && a._creationTime > b._creationTime))) {
          yield a;
          a = await read(current);
        } else if (b) {
          yield b;
          b = await read(legacy);
        }
      }
    }
    try {
      for await (const candidate of candidates()) {
        lastCandidateContext = {
          sid: candidate.sid, generationId: candidate.generationId, candidateCreatedAt: candidate.createdAt, phase: "candidate",
        };
        const generationId = candidate.generationId;
        if (!generationId) {
          skippedNoGenerationId += 1;
          continue;
        }
        const video = generationId.startsWith("video:")
          ? await ctx.db.query("videoJobs").withIndex("by_generationId", (q) => q.eq("generationId", generationId)).first()
          : null;
        if (video && video.status !== "completed" && video.status !== "failed") continue;
        const dedupeKey = `${candidate.sid}:${generationId}`;
        if (seen.has(dedupeKey)) {
          duplicateCandidates += 1;
          continue;
        }
        seen.add(dedupeKey);
        lastCandidateContext = {...lastCandidateContext, phase: "load_ledger" };
        const ledgerEntries = await generationLedger(ctx, { sid: candidate.sid, generationId });
        const settlement = summarizeGenerationSettlement(ledgerEntries);
        if (settlement.state !== "reserved") {
          skippedSettled += 1;
          continue;
        }
        lastCandidateContext = {...lastCandidateContext, phase: "load_session", reservedAmount: settlement.reservedAmount };
        const session = await sessionBySid(ctx, candidate.sid).first();
        if (!session) {
          skippedMissingSession += 1;
          continue;
        }
        if (settlement.reservedAmount <= 0) {
          skippedSettled += 1;
          continue;
        }
        await refundHold(ctx, session, generationId, ledgerEntries, settlement, now, lastCandidateContext);
        released += 1;
        totalRefundedCredits += settlement.reservedAmount;
        if (released >= limit) break;
      }
      return {
        scanned, released, skippedSettled, skippedMissingSession, skippedNoGenerationId,
        duplicateCandidates, totalRefundedCredits, cutoff, maxAgeMs, limit,
      };
    } catch (error) {
      console.error("[Sessions] reconcileStaleReservations failed:", {
        cutoff, maxAgeMs, limit, scanned, released,
        skippedSettled, skippedMissingSession, skippedNoGenerationId, duplicateCandidates, totalRefundedCredits,
        lastCandidateContext: sanitizeCandidateContext(lastCandidateContext),
        error,
      });
      throw error;
    } finally {
      await Promise.all([current.return?.(), legacy.return?.()]);
    }
  },
});

export const addCreditsInternal = internalMutation({
  args: { sid: v.string(), amount: v.number(), reason: v.string(), invoiceId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    validatePositiveAmount(args.amount);
    const session = await sessionBySid(ctx, args.sid).first();
    if (!session) throw new Error("Session not found");
    const newCredits = session.credits + args.amount;
    const nextTier = resolveTier(session.tier);
    await ctx.db.patch(session._id, { credits: newCredits, tier: nextTier });
    await ctx.db.insert("creditLedger", { sid: args.sid, delta: args.amount, reason: args.reason, createdAt: Date.now() });
    return { newBalance: newCredits };
  },
});

// The public action and its internal mutation must accept exactly the same
// charge inputs. Authentication is checked at the action and never forwarded.
const reservation = { sid: v.string(), generationId: v.string() };
const hold = { ...reservation, amount: v.number(), modelId: v.string(), costUsd: v.optional(v.number()) };
const charge = {
  ...hold, actualAmount: v.optional(v.number()), actualCostUsd: v.optional(v.number()),
  actualMicroCredits: v.optional(v.number()),
};
type Reservation = ObjectType<typeof reservation>;
type Hold = ObjectType<typeof hold>;
type Charge = ObjectType<typeof charge>;

function generationLedger(ctx: MutationCtx, { sid, generationId }: Reservation) {
  return ctx.db.query("creditLedger")
    .withIndex("by_generationId", q => q.eq("generationId", generationId).eq("sid", sid)).collect();
}

async function loadReservation(ctx: MutationCtx, args: Reservation) {
  const session = await sessionBySid(ctx, args.sid).first();
  if (!session) return null;
  const ledgerEntries = await generationLedger(ctx, args);
  return { session, ledgerEntries, settlement: summarizeGenerationSettlement(ledgerEntries) };
}

function validateCharge({ amount, costUsd, actualAmount, actualCostUsd, actualMicroCredits }: Charge) {
  validatePositiveAmount(amount);
  for (const value of [costUsd, actualAmount, actualCostUsd, actualMicroCredits]) {
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) throw new Error("Invalid generation cost");
  }
}

export async function reserveCreditsInTransaction(ctx: MutationCtx, args: Hold) {
  const reservation = await loadReservation(ctx, args);
  if (!reservation) return { success: false, error: "Session not found" };
  const { session, settlement } = reservation;
  // Generation IDs are one-way settled keys. Once released or charged,
  // they cannot be reserved again.
  if (settlement.state === "released" || settlement.state === "charged") {
    return { success: false, error: "Generation already settled" };
  }
  if (settlement.state === "reserved") return { success: true, newBalance: session.credits, alreadyReserved: true };
  validateCharge(args);
  const costUsd = args.costUsd ?? 0;
  const spendCheck = checkDailySpendLimit(session, costUsd);
  if (!spendCheck.allowed) {
    return {
      success: false, error: "Daily spending limit exceeded", dailyLimit: spendCheck.limit, dailySpent: spendCheck.currentSpend,
      remaining: spendCheck.remaining,
    };
  }
  if (session.credits < args.amount) {
    return { success: false, error: "Insufficient credits", required: args.amount, available: session.credits };
  }
  const newCredits = session.credits - args.amount;
  const now = Date.now();
  const nextTier = resolveTier(session.tier);
  const todayStart = getUtcDayStart(now);
  const newDailySpend = spendCheck.resetNeeded ? costUsd : (session.dailySpendUsd ?? 0) + costUsd;
  await ctx.db.patch(session._id, {
    credits: newCredits, tier: nextTier, dailySpendUsd: newDailySpend,
    lastDayReset: spendCheck.resetNeeded ? todayStart : session.lastDayReset,
  });
  await ctx.db.insert("creditLedger", {
    sid: args.sid, delta: -args.amount, reason: "reservation", pendingReservation: true, modelId: args.modelId,
    costUsd: args.costUsd, generationId: args.generationId, createdAt: now,
  });
  return { success: true, newBalance: newCredits };
}

export const reserveCreditsInternal = internalMutation({ args: hold, handler: reserveCreditsInTransaction });

// A failed generation and a stale hold refund the same credits. Only a hold
// from the current spending day can lower that day's exposure.
async function refundHold(
  ctx: MutationCtx, session: Doc<"sessions">, generationId: string, entries: Doc<"creditLedger">[],
  { reservedAmount, reservationCostUsd }: GenerationSettlementSummary, now: number, trace?: ReconcileCandidateContext,
) {
  const cost = reservationMatchesSpendDay(entries, session.lastDayReset) ? reservationCostUsd : 0;
  const credits = session.credits + reservedAmount;
  const dailySpendUsd = Math.max(0, (session.dailySpendUsd ?? 0) - cost);
  if (trace) {
    trace.phase = "patch_session";
    trace.sessionId = session._id;
  }
  await ctx.db.patch(session._id, { credits, tier: resolveTier(session.tier), dailySpendUsd });
  if (trace) trace.phase = "insert_refund";
  await ctx.db.insert("creditLedger", { sid: session.sid, delta: reservedAmount, reason: "refund", generationId, createdAt: now });
  await closePendingHolds(ctx, entries);
  return credits;
}

export async function releaseReservationInTransaction(ctx: MutationCtx, args: Reservation) {
  const reservation = await loadReservation(ctx, args);
  if (!reservation) return { success: false, error: "Session not found" };
  const { session, ledgerEntries, settlement } = reservation;
  // Release is idempotent and one-way: once released or charged, never refund again.
  if (settlement.state !== "reserved") return { success: true, newBalance: session.credits, alreadyReleased: true };
  const newBalance = await refundHold(ctx, session, args.generationId, ledgerEntries, settlement, Date.now());
  return { success: true, newBalance };
}

export const releaseReservationInternal = internalMutation({ args: reservation, handler: releaseReservationInTransaction });

export async function deductCreditsInTransaction(ctx: MutationCtx, args: Charge) {
  const reservation = await loadReservation(ctx, args);
  if (!reservation) return { success: false, error: "Session not found" };
  const { session, ledgerEntries, settlement } = reservation;
  if (settlement.state === "charged") return { success: true, newBalance: session.credits, alreadyCharged: true };
  validateCharge(args);
  let chargeAmount = args.actualAmount ?? args.amount;
  const chargeCostUsd = args.actualCostUsd ?? args.costUsd;
  const recordCharge = (amount: number, costUsd: number | undefined) => ctx.db.insert("creditLedger", {
    sid: args.sid, delta: -amount, reason: "generation", modelId: args.modelId, costUsd,
    generationId: args.generationId, createdAt: Date.now(),
  });
  // A chat turn (#493) is charged its fraction of a credit: it joins the session's carried fraction, the whole credits
  // in the sum are taken from the hold, and the rest is carried. The carry stays under one credit, so the credits
  // taken never pass the hold when the fraction is capped at it.
  let carryMicro: number | undefined;
  if (args.actualMicroCredits !== undefined && settlement.state !== "none") {
    const turnMicro = Math.max(0, Math.min(Math.ceil(args.actualMicroCredits), settlement.reservedAmount * MICRO_CREDITS_PER_CREDIT));
    const totalMicro = (session.chatCreditCarryMicro ?? 0) + turnMicro;
    chargeAmount = Math.min(Math.floor(totalMicro / MICRO_CREDITS_PER_CREDIT), settlement.reservedAmount);
    carryMicro = Math.min(totalMicro - chargeAmount * MICRO_CREDITS_PER_CREDIT, MICRO_CREDITS_PER_CREDIT - 1);
  }
  const carry = carryMicro === undefined ? {} : { chatCreditCarryMicro: carryMicro };
  const sameSpendDay = reservationMatchesSpendDay(ledgerEntries, session.lastDayReset);
  if (settlement.state === "released") {
    // The hold was refunded before settlement (for example by the stale-reservation sweep, or a late
    // success after a release). Charge what the wallet can still cover and mark the work charged.
    const chargedNow = Math.min(chargeAmount, session.credits);
    const newBalance = session.credits - chargedNow;
    await recordCharge(chargedNow, chargeCostUsd);
    await ctx.db.patch(session._id, {
      credits: newBalance,
      dailySpendUsd: sameSpendDay ? (session.dailySpendUsd ?? 0) + (chargeCostUsd ?? 0) : session.dailySpendUsd ?? 0,
      ...carry,
    });
    return chargedNow < chargeAmount
      ? { success: true, newBalance, converted: true, shortfall: chargeAmount - chargedNow }
      : { success: true, newBalance, converted: true };
  }
  if (settlement.state === "reserved") {
    const { reservedAmount, reservationCostUsd } = settlement;
    const settlementOutcome = computeReservedChargeOutcome({
      currentCredits: session.credits, currentDailySpendUsd: session.dailySpendUsd ?? 0, reservedAmount, reservationCostUsd,
      chargeAmount, chargeCostUsd,
    });
    await closePendingHolds(ctx, ledgerEntries);
    const { mode, newBalance, generationCostUsd } = settlementOutcome;
    const charged = mode === "shortfall" ? reservedAmount : chargeAmount;
    await recordCharge(charged, generationCostUsd);
    await ctx.db.insert("creditLedger", {
      sid: args.sid, delta: reservedAmount, reason: "refund", generationId: args.generationId, createdAt: Date.now(),
    });
    const result = { success: true, newBalance, converted: true };
    if (mode === "shortfall") return { ...result, shortfall: settlementOutcome.shortfall };
    // Only adjust the admission day's spend. Save any fractional chat carry in the same write.
    const changes: Partial<Doc<"sessions">> = carry;
    if (mode !== "exact") changes.credits = newBalance;
    if (sameSpendDay && (mode !== "exact" || settlementOutcome.dailySpendChanged)) {
      changes.dailySpendUsd = settlementOutcome.newDailySpendUsd;
    }
    if (Object.keys(changes).length) await ctx.db.patch(session._id, changes);
    if (mode === "exact") return { ...result, chargedCredits: charged };
    return mode === "refund_excess"
      ? { ...result, refunded: settlementOutcome.refunded, chargedCredits: charged }
      : { ...result, additionalCharged: settlementOutcome.additionalCharged };
  }
  if (session.credits < chargeAmount) {
    return { success: false, error: "Insufficient credits", required: chargeAmount, available: session.credits };
  }
  const newCredits = session.credits - chargeAmount;
  const nextTier = resolveTier(session.tier);
  await ctx.db.patch(session._id, { credits: newCredits, tier: nextTier });
  await recordCharge(chargeAmount, chargeCostUsd);
  return { success: true, newBalance: newCredits };
}

export const deductCreditsInternal = internalMutation({ args: charge, handler: deductCreditsInTransaction });

export const reserveCredits = action({
  args: { ...hold, serverSecret: v.string() },
  handler: async (ctx, { serverSecret, ...input }): ReturnType<typeof reserveCreditsInTransaction> => {
    validateServerSecret(serverSecret);
    return ctx.runMutation(internal.sessions.reserveCreditsInternal, input);
  },
});

export const releaseReservation = action({
  args: { ...reservation, serverSecret: v.string() },
  handler: async (ctx, { serverSecret, ...input }): ReturnType<typeof releaseReservationInTransaction> => {
    validateServerSecret(serverSecret);
    return ctx.runMutation(internal.sessions.releaseReservationInternal, input);
  },
});

export const deductCredits = action({
  args: { ...charge, serverSecret: v.string() },
  handler: async (ctx, { serverSecret, ...input }): ReturnType<typeof deductCreditsInTransaction> => {
    validateServerSecret(serverSecret);
    return ctx.runMutation(internal.sessions.deductCreditsInternal, input);
  },
});

export const upgradeToAdminInternal = internalMutation({
  args: { sid: v.string() },
  handler: async (ctx, args) => {
    const session = await sessionBySid(ctx, args.sid).first();
    if (!session) throw new Error("Session not found");
    await ctx.db.patch(session._id, { tier: "admin", adminUntil: Date.now() + ADMIN_WINDOW_MS });
    return { success: true };
  },
});

// Returns admin sessions whose window has passed to "paid". Also returns admin sessions that have no window: those were
// upgraded before windows existed, when the session cookie's own expiry limited them.
export const expireAdminSessions = internalMutation({
  args: {},
  handler: async (ctx) => {
    // A missing window sorts before every number, so this range holds exactly the sessions to return.
    const due = await ctx.db.query("sessions")
      .withIndex("by_tier_adminUntil", (q) => q.eq("tier", "admin").lte("adminUntil", Date.now())).take(ADMIN_EXPIRY_BATCH);
    for (const session of due) await ctx.db.patch(session._id, { tier: "paid", adminUntil: undefined });
    // A full batch may leave more behind: carry on now rather than at the next cron run.
    if (due.length === ADMIN_EXPIRY_BATCH) await ctx.scheduler.runAfter(0, internal.sessions.expireAdminSessions, {});
    return { expired: due.length };
  },
});

export const upgradeToAdmin = action({
  args: { sid: v.string(), serverSecret: v.string() },
  handler: async (ctx, args) => {
    const expectedSecret = process.env.ADMIN_PASSWORD_SECRET;
    if (!expectedSecret || !timingSafeCompare(args.serverSecret, expectedSecret)) throw new Error("Unauthorized");
    await ctx.runMutation(internal.sessions.upgradeToAdminInternal, { sid: args.sid });
    return { success: true };
  },
});

// Internal mutation to log admin API usage. SECURITY: Admin bypasses credit checks, so we log usage separately for audit
// trail. This enables monitoring of admin activity and detection of credential compromise.
const usage = {
  sid: v.string(), endpoint: v.string(), modelId: v.string(), estimatedCredits: v.number(), estimatedCostUsd: v.number(),
};
export const logAdminUsageInternal = internalMutation({
  args: usage,
  handler: async (ctx, args) => {
    await ctx.db.insert("adminAuditLog", { ...args, createdAt: Date.now() });
  },
});

export const logAdminUsage = action({
  args: { ...usage, serverSecret: v.string() },
  handler: async (ctx, { serverSecret, ...input }) => {
    validateServerSecret(serverSecret);
    await ctx.runMutation(internal.sessions.logAdminUsageInternal, input);
  },
});

/** Query to get admin daily spend for monitoring. SECURITY: Useful for detecting potential admin credential compromise. */
export const getAdminDailySpend = query({
  args: { serverSecret: v.string() },
  handler: async (ctx, args) => {
    validateServerSecret(args.serverSecret);
    const todayStart = getUtcDayStart();
    const entries = await ctx.db.query("adminAuditLog").withIndex("by_createdAt").filter((q) => q.gte(q.field("createdAt"), todayStart))
      .collect();
    const totalUsd = entries.reduce((sum, e) => sum + e.estimatedCostUsd, 0);
    const totalCredits = entries.reduce((sum, e) => sum + e.estimatedCredits, 0);
    return { todayStart, totalUsd, totalCredits, requestCount: entries.length };
  },
});
