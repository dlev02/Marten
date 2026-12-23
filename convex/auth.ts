import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { Anonymous } from "@convex-dev/auth/providers/Anonymous";
import {
  convexAuth,
  createAccount,
  invalidateSessions,
  modifyAccountCredentials,
  retrieveAccount,
  signInViaProvider,
  type GenericActionCtxWithAuthConfig,
} from "@convex-dev/auth/server";
import { ConvexError, type Value } from "convex/values";
import { internal } from "./_generated/api";
import type { DataModel, Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { passwordResetEmail } from "./lib/passwordReset";
import {
  hashPasswordPbkdf2,
  isPbkdf2Hash,
  verifyLegacyScrypt,
  verifyPasswordPbkdf2,
} from "./lib/passwordHash";
import { providerRateLimiter } from "./lib/providerLimits";
import { reserveResetEmail } from "./lib/resetLimits";
import { revokeAllAgentAccess } from "./agentAccess";
import { MAX_FAILED_SIGN_IN_ATTEMPTS_PER_HOUR } from "./sessions";

const INVALID_CREDENTIALS_MESSAGE = "The email or password is incorrect.";
const TOO_MANY_ATTEMPTS_MESSAGE =
  "Too many sign-in attempts. Wait a few minutes and try again.";
const ACCOUNT_EXISTS_MESSAGE =
  "An account with that email already exists. Try signing in instead.";
const INVALID_CODE_MESSAGE =
  "That code is invalid or expired. Check it or request a new one.";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

function validatePasswordLength(password: unknown) {
  if (typeof password === "string" && password.length > 1024)
    throw new ConvexError("Use a password with at most 1,024 characters.");
}

function validateNewPassword(password: unknown): string {
  validatePasswordLength(password);
  if (typeof password !== "string" || password.length < 12)
    throw new ConvexError("Use a password with at least 12 characters.");
  return password;
}

function parseProfile(params: Partial<Record<string, Value | undefined>>) {
  validatePasswordLength(params.password);
  validatePasswordLength(params.newPassword);
  const email = String(params.email ?? "")
    .trim()
    .toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new ConvexError("Enter a valid email address.");
  return {
    email,
    ...(typeof params.name === "string" && params.name.trim()
      ? { name: params.name.trim().slice(0, 80) }
      : {}),
  };
}

async function lookupAccount(
  ctx: GenericActionCtxWithAuthConfig<DataModel>,
  email: string,
): Promise<{ account: Doc<"authAccounts">; user: Doc<"users"> } | null> {
  try {
    return (await retrieveAccount(ctx, {
      provider: "password",
      account: { id: email },
    })) as { account: Doc<"authAccounts">; user: Doc<"users"> };
  } catch (error) {
    if (errorText(error).includes("InvalidAccountId")) return null;
    throw error;
  }
}

/**
 * Verifies legacy Lucia Scrypt hashes in the signIn action (where Convex allows
 * up to 10 minutes instead of the 1-second mutation CPU limit), enforces the
 * existing account throttle, and transparently upgrades valid logins to native
 * Web Crypto PBKDF2 so subsequent sign-ins finish in milliseconds.
 */
async function verifyAndUpgradeLegacyPassword(
  ctx: GenericActionCtxWithAuthConfig<DataModel>,
  account: Doc<"authAccounts">,
  email: string,
  secret: string,
): Promise<boolean> {
  const limited = await ctx.runQuery(internal.sessions.isAccountRateLimited, {
    accountId: account._id,
  });
  if (limited) throw new ConvexError(TOO_MANY_ATTEMPTS_MESSAGE);
  const valid =
    typeof account.secret === "string" &&
    (await verifyLegacyScrypt(secret, account.secret));
  if (!valid) return false;
  await modifyAccountCredentials(ctx, {
    provider: "password",
    account: { id: email, secret },
  });
  return true;
}

const passwordProvider = ConvexCredentials<DataModel>({
  id: "password",
  crypto: {
    hashSecret: hashPasswordPbkdf2,
    verifySecret: verifyPasswordPbkdf2,
  },
  extraProviders: [passwordResetEmail],
  authorize: async (params, ctx) => {
    const flow = params.flow;
    const profile = parseProfile(params);
    const { email } = profile;

    if (flow === "signIn") {
      if (typeof params.password !== "string" || !params.password.length)
        throw new ConvexError(INVALID_CREDENTIALS_MESSAGE);
      const secret = params.password;
      const existing = await lookupAccount(ctx, email);
      if (!existing) throw new ConvexError(INVALID_CREDENTIALS_MESSAGE);
      if (existing.account.secret && !isPbkdf2Hash(existing.account.secret))
        await verifyAndUpgradeLegacyPassword(
          ctx,
          existing.account,
          email,
          secret,
        );
      try {
        const retrieved = await retrieveAccount(ctx, {
          provider: "password",
          account: { id: email, secret },
        });
        return { userId: retrieved.user._id };
      } catch (error) {
        if (error instanceof ConvexError) throw error;
        const text = errorText(error);
        if (text.includes("TooManyFailedAttempts"))
          throw new ConvexError(TOO_MANY_ATTEMPTS_MESSAGE);
        if (
          text.includes("InvalidAccountId") ||
          text.includes("InvalidSecret")
        )
          throw new ConvexError(INVALID_CREDENTIALS_MESSAGE);
        throw error;
      }
    }

    if (flow === "signUp") {
      const secret = validateNewPassword(params.password);
      const existing = await lookupAccount(ctx, email);
      if (existing?.account.secret && !isPbkdf2Hash(existing.account.secret))
        await verifyAndUpgradeLegacyPassword(
          ctx,
          existing.account,
          email,
          secret,
        );
      try {
        const created = await createAccount(ctx, {
          provider: "password",
          account: { id: email, secret },
          profile,
          shouldLinkViaEmail: false,
          shouldLinkViaPhone: false,
        });
        return { userId: created.user._id };
      } catch (error) {
        if (error instanceof ConvexError) throw error;
        const text = errorText(error);
        if (
          text.includes("TooManyFailedAttempts") ||
          text.includes("too many failed attempts")
        )
          throw new ConvexError(TOO_MANY_ATTEMPTS_MESSAGE);
        if (text.includes("already exists"))
          throw new ConvexError(ACCOUNT_EXISTS_MESSAGE);
        throw error;
      }
    }

    if (flow === "reset") {
      if (params.code !== undefined)
        throw new ConvexError(
          "Enter your reset code and new password to finish resetting.",
        );
      const existing = await lookupAccount(ctx, email);
      // Do not reveal whether an email address has an account.
      if (!existing) return null;
      return await signInViaProvider(ctx, passwordResetEmail, {
        accountId: existing.account._id,
        params,
      });
    }

    if (flow === "reset-verification") {
      const newPassword = validateNewPassword(params.newPassword);
      const existing = await lookupAccount(ctx, email);
      if (!existing) throw new ConvexError(INVALID_CODE_MESSAGE);
      let result: {
        userId: Id<"users">;
        sessionId: Id<"authSessions">;
      } | null;
      try {
        result = await signInViaProvider(ctx, passwordResetEmail, { params });
      } catch (error) {
        if (error instanceof ConvexError) throw error;
        const text = errorText(error);
        if (
          /Could not verify|InvalidVerificationCode|Invalid code|TooManyFailedAttempts/i.test(
            text,
          )
        )
          throw new ConvexError(
            text.includes("TooManyFailedAttempts")
              ? TOO_MANY_ATTEMPTS_MESSAGE
              : INVALID_CODE_MESSAGE,
          );
        throw error;
      }
      if (!result || existing.account.userId !== result.userId)
        throw new ConvexError(INVALID_CODE_MESSAGE);
      await modifyAccountCredentials(ctx, {
        provider: "password",
        account: { id: email, secret: newPassword },
      });
      await invalidateSessions(ctx, {
        userId: result.userId,
        except: [result.sessionId],
      });
      return { userId: result.userId, sessionId: result.sessionId };
    }

    throw new ConvexError("Unsupported authentication request.");
  },
});

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  // Failed password sign-ins are limited per account: ten in an hour, then
  // one more attempt every six minutes. Successful sign-ins are unaffected.
  signIn: { maxFailedAttempsPerHour: MAX_FAILED_SIGN_IN_ATTEMPTS_PER_HOUR },
  callbacks: {
    afterUserCreatedOrUpdated: async (ctx, args) => {
      if (args.profile.isAnonymous && !args.existingUserId) {
        const budget = await providerRateLimiter.limit(
          ctx as MutationCtx,
          "demoSignup",
        );
        if (!budget.ok)
          throw new ConvexError("The demo is busy. Please try again later.");
      }
      if (
        args.type === "email" &&
        args.provider.id === "folio-password-reset" &&
        args.profile.email
      )
        await reserveResetEmail(ctx as MutationCtx, args.profile.email);
      // Password has no `verify` option today; if email verification is added
      // later, this condition will also fire there and must be revisited.
      if (args.type === "verification" && args.provider.id === "password") {
        const userId = (args.existingUserId ?? args.userId) as Id<"users">;
        await revokeAllAgentAccess(ctx as MutationCtx, userId);
      }
    },
  },
  providers: [Anonymous, passwordProvider],
});
