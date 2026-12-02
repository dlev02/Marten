import { Password } from "@convex-dev/auth/providers/Password";
import { Anonymous } from "@convex-dev/auth/providers/Anonymous";
import { convexAuth } from "@convex-dev/auth/server";
import { passwordResetEmail } from "./lib/passwordReset";
import { reserveResetEmail } from "./lib/resetLimits";
import { revokeAllAgentAccess } from "./agentAccess";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { providerRateLimiter } from "./lib/providerLimits";
import { ConvexError } from "convex/values";
export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  // Failed password sign-ins are limited per account: ten in an hour, then
  // one more attempt every six minutes. Successful sign-ins are unaffected.
  signIn: { maxFailedAttempsPerHour: 10 },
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
  providers: [
    Anonymous,
    Password({
      reset: passwordResetEmail,
      profile(params) {
        // The provider's requirements callback only covers creation/reset;
        // guard sign-in before it reaches the password hasher too.
        for (const candidate of [params.password, params.newPassword])
          if (typeof candidate === "string" && candidate.length > 1024)
            throw new Error("Use a password with at most 1,024 characters.");
        const email = String(params.email ?? "")
          .trim()
          .toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
          throw new Error("Enter a valid email address.");
        return {
          email,
          ...(typeof params.name === "string"
            ? { name: params.name.trim().slice(0, 80) }
            : {}),
        };
      },
      validatePasswordRequirements(password) {
        if (typeof password === "string" && password.length > 1024)
          throw new Error("Use a password with at most 1,024 characters.");
        if (typeof password !== "string" || password.length < 12)
          throw new Error("Use a password with at least 12 characters.");
      },
    }),
  ],
});
