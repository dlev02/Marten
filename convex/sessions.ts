import { v } from "convex/values";
import { internalQuery } from "./_generated/server";

export const MAX_FAILED_SIGN_IN_ATTEMPTS_PER_HOUR = 10;

/** Lets actions confirm a session row still exists before doing user work. */
export const isActive = internalQuery({
  args: { sessionId: v.id("authSessions") },
  returns: v.boolean(),
  handler: async (ctx, { sessionId }) => (await ctx.db.get(sessionId)) !== null,
});

/**
 * Mirrors Convex Auth's authRateLimits token bucket so action-side legacy
 * Scrypt checks enforce throttling before burning password-verification CPU.
 */
export const isAccountRateLimited = internalQuery({
  args: { accountId: v.id("authAccounts") },
  returns: v.boolean(),
  handler: async (ctx, { accountId }) => {
    const limit = await ctx.db
      .query("authRateLimits")
      .withIndex("identifier", (q) => q.eq("identifier", accountId))
      .unique();
    if (limit === null) return false;
    const elapsed = Date.now() - limit.lastAttemptTime;
    const refillRate = MAX_FAILED_SIGN_IN_ATTEMPTS_PER_HOUR / (60 * 60 * 1000);
    const attemptsLeft = Math.min(
      MAX_FAILED_SIGN_IN_ATTEMPTS_PER_HOUR,
      limit.attemptsLeft + elapsed * refillRate,
    );
    return attemptsLeft < 1;
  },
});
