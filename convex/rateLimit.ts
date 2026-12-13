import { sessionBySid } from "./_helpers/session";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { v, type ObjectType } from "convex/values";
import { validateServerSecret } from "./_helpers/auth";

// Rate limit configuration for different endpoints. windowMs: Duration of the rate limit window in milliseconds maxRequests:
// Maximum number of requests allowed in the window
export const RATE_LIMITS = {
  chat: { windowMs: 60_000, maxRequests: 20 }, // 20 requests per minute
  // Four bulk verses at once, about 15 s each, come to about 16 a minute (#530). Replays of a request do not count.
  "generate-image": { windowMs: 60_000, maxRequests: 20 },
  // Not an endpoint: the allowance checkRateLimit applies to an owner's "generate-image" requests, counted in that
  // endpoint's record. The owner paints eight verses at once (#552).
  "generate-image-owner": { windowMs: 60_000, maxRequests: 40 },
  // Quotes are read when a verse or the composer opens; they call no model and reserve nothing.
  "image-quote": { windowMs: 60_000, maxRequests: 30 }, "chat-quote": { windowMs: 60_000, maxRequests: 30 },
  "generate-video": { windowMs: 60_000, maxRequests: 3 }, "admin-login": { windowMs: 900_000, maxRequests: 5 }, // 5 attempts per 15 minutes
  "guest-token": { windowMs: 60_000, maxRequests: 30 }, "session-recovery": { windowMs: 900_000, maxRequests: 5 },
  session: { windowMs: 60_000, maxRequests: 10 }, // 10 session creates per minute
  invoice: { windowMs: 60_000, maxRequests: 10 }, // 10 invoice creates per minute
  "invoice-status": { windowMs: 60_000, maxRequests: 30 }, // 30 invoice status checks/confirms per minute
  feedback: { windowMs: 60_000, maxRequests: 5 }, // 5 feedback submissions per minute
  "public-images-discovery": { windowMs: 60_000, maxRequests: 120 }, // 120 discovery requests per minute
  "public-images-verse": { windowMs: 60_000, maxRequests: 60 }, // 60 verse lookups per minute
  "public-images-history": { windowMs: 60_000, maxRequests: 30 }, // 30 history requests per minute
  "public-images-chapter": { windowMs: 60_000, maxRequests: 20 }, // 20 chapter requests per minute
  // Cheap reads and catalog lookups that run before, or without, a session.
  "session-read": { windowMs: 60_000, maxRequests: 60 }, "image-models": { windowMs: 60_000, maxRequests: 30 },
  "chat-models": { windowMs: 60_000, maxRequests: 30 }, "video-config": { windowMs: 60_000, maxRequests: 30 },
  readiness: { windowMs: 60_000, maxRequests: 120 }, lnurlp: { windowMs: 60_000, maxRequests: 120 },
} as const;

export type RateLimitEndpoint = keyof typeof RATE_LIMITS;

// The allowance for an endpoint. An owner's image requests get the owner's allowance (#552): the session must be a current
// admin, unrevoked, whose admin window has not lapsed (a cron demotes it later, convex/sessions.ts).
async function allowanceFor(ctx: QueryCtx, endpoint: RateLimitEndpoint, sid: string | undefined, now: number) {
  if (endpoint === "generate-image" && sid) {
    const session = await sessionBySid(ctx, sid).unique();
    const owner = session?.tier === "admin" && session.revokedAt === undefined && (session.adminUntil === undefined || session.adminUntil > now);
    if (owner) return RATE_LIMITS["generate-image-owner"];
  }
  return RATE_LIMITS[endpoint];
}

const limitArgs = { identifier: v.string(), endpoint: v.string(), serverSecret: v.string(), sid: v.optional(v.string()) };

async function currentWindow(ctx: QueryCtx, args: ObjectType<typeof limitArgs>) {
  validateServerSecret(args.serverSecret);
  const endpoint = args.endpoint as RateLimitEndpoint;
  if (!Object.prototype.hasOwnProperty.call(RATE_LIMITS, endpoint)) return null;
  const now = Date.now();
  const { windowMs, maxRequests } = await allowanceFor(ctx, endpoint, args.sid, now);
  const row = await ctx.db.query("rateLimits").withIndex("by_identifier_endpoint", q =>
    q.eq("identifier", args.identifier).eq("endpoint", args.endpoint)
  ).first();
  const active = row && now < row.windowStart + windowMs;
  const windowStart = active ? row.windowStart : now;
  return {
    now, windowStart, id: row?._id, count: active ? row.count : 0, limit: maxRequests,
    resetAt: windowStart + windowMs,
  };
}

export const checkRateLimit = mutation({
  args: limitArgs,
  handler: async (ctx, args) => {
    const window = await currentWindow(ctx, args);
    if (!window) return { allowed: true };
    const { now, count, id, limit, resetAt } = window;
    if (count >= limit) return { allowed: false, retryAfter: Math.ceil((resetAt - now) / 1000), remaining: 0 };
    const change = { count: count + 1, windowStart: window.windowStart };
    if (id) await ctx.db.patch(id, change);
    else await ctx.db.insert("rateLimits", { identifier: args.identifier, endpoint: args.endpoint, ...change });
    return { allowed: true, remaining: limit - count - 1 };
  },
});

export const getRateLimitStatus = query({
  args: limitArgs,
  handler: async (ctx, args) => {
    const window = await currentWindow(ctx, args);
    if (!window) return { remaining: 999, resetAt: Date.now() };
    return { remaining: Math.max(0, window.limit - window.count), resetAt: window.resetAt, limit: window.limit };
  },
});

const ADMIN_LOGIN_BASE_LOCKOUT_DURATION = 60 * 60 * 1000; // 1 hour base lockout
const ADMIN_LOGIN_MAX_LOCKOUT_DURATION = 24 * 60 * 60 * 1000; // 24 hour max lockout
const ADMIN_LOGIN_MAX_ATTEMPTS = 5;
const ADMIN_LOGIN_WINDOW = 15 * 60 * 1000; // 15 minute window

function calculateLockoutDuration(lockoutCount: number): number {
  const multiplier = Math.pow(2, lockoutCount);
  const duration = ADMIN_LOGIN_BASE_LOCKOUT_DURATION * multiplier;
  return Math.min(duration, ADMIN_LOGIN_MAX_LOCKOUT_DURATION);
}

export const checkAdminLoginAllowed = query({
  args: { serverSecret: v.string(), ipHash: v.string() },
  handler: async (ctx, args): Promise<{
    allowed: boolean; lockedUntil?: number; attemptsRemaining?: number; lockoutCount?: number;
  }> => {
    validateServerSecret(args.serverSecret);
    const record = await ctx.db.query("adminLoginAttempts").withIndex("by_ipHash", (q) => q.eq("ipHash", args.ipHash)).first();
    if (!record) return { allowed: true, attemptsRemaining: ADMIN_LOGIN_MAX_ATTEMPTS };
    const now = Date.now();
    const lockoutCount = record.lockoutCount ?? 0;
    if (record.lockedUntil && record.lockedUntil > now) return { allowed: false, lockedUntil: record.lockedUntil, lockoutCount };
    const windowStart = now - ADMIN_LOGIN_WINDOW;
    if (record.lastAttempt < windowStart) return { allowed: true, attemptsRemaining: ADMIN_LOGIN_MAX_ATTEMPTS };
    if (record.attemptCount >= ADMIN_LOGIN_MAX_ATTEMPTS) {
      // Should be locked but lockedUntil wasn't set - race condition edge case
      // Use exponential backoff based on current lockout count
      const lockoutDuration = calculateLockoutDuration(lockoutCount);
      return { allowed: false, lockedUntil: record.lastAttempt + lockoutDuration, lockoutCount };
    }
    return { allowed: true, attemptsRemaining: ADMIN_LOGIN_MAX_ATTEMPTS - record.attemptCount };
  },
});

export const recordFailedAdminLogin = mutation({
  args: { ipHash: v.string(), serverSecret: v.string() },
  handler: async (ctx, args): Promise<{ locked: boolean; lockedUntil?: number; attemptsRemaining: number; lockoutCount?: number; }> => {
    validateServerSecret(args.serverSecret);
    const now = Date.now();
    const record = await ctx.db.query("adminLoginAttempts").withIndex("by_ipHash", (q) => q.eq("ipHash", args.ipHash)).first();
    if (!record) {
      await ctx.db.insert("adminLoginAttempts", { ipHash: args.ipHash, attemptCount: 1, lastAttempt: now, lockoutCount: 0 });
      return { locked: false, attemptsRemaining: ADMIN_LOGIN_MAX_ATTEMPTS - 1 };
    }
    const windowStart = now - ADMIN_LOGIN_WINDOW;
    const lockoutExpired = record.lockedUntil !== undefined && record.lockedUntil <= now;
    // Reset attempt counter when the window expires or a lockout has elapsed.
    // Preserve lockoutCount for backoff.
    if (record.lastAttempt < windowStart || lockoutExpired) {
      await ctx.db.patch(record._id, { attemptCount: 1, lastAttempt: now, lockedUntil: undefined });
      return { locked: false, attemptsRemaining: ADMIN_LOGIN_MAX_ATTEMPTS - 1 };
    }
    const newCount = record.attemptCount + 1;
    const currentLockoutCount = record.lockoutCount ?? 0;
    if (newCount >= ADMIN_LOGIN_MAX_ATTEMPTS) {
      const newLockoutCount = currentLockoutCount + 1;
      const lockoutDuration = calculateLockoutDuration(currentLockoutCount);
      const lockedUntil = now + lockoutDuration;
      await ctx.db.patch(record._id, { attemptCount: newCount, lastAttempt: now, lockedUntil, lockoutCount: newLockoutCount });
      return { locked: true, lockedUntil, attemptsRemaining: 0, lockoutCount: newLockoutCount };
    }
    await ctx.db.patch(record._id, { attemptCount: newCount, lastAttempt: now });
    return { locked: false, attemptsRemaining: ADMIN_LOGIN_MAX_ATTEMPTS - newCount };
  },
});

export const clearAdminLoginAttempts = mutation({
  args: { ipHash: v.string(), serverSecret: v.string() },
  handler: async (ctx, args): Promise<void> => {
    validateServerSecret(args.serverSecret);
    const record = await ctx.db.query("adminLoginAttempts").withIndex("by_ipHash", (q) => q.eq("ipHash", args.ipHash)).first();
    if (record) await ctx.db.delete(record._id);
  },
});
