import { ConvexError, v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { providerRateLimiter } from "./lib/providerLimits";
import { requirePersonalWorkspace } from "./simplefinInternal";

export const reserve = internalMutation({
  args: {
    userId: v.id("users"),
    operation: v.union(
      v.literal("plaidLink"),
      v.literal("plaidExchange"),
      v.literal("bankSync"),
      v.literal("bankPreview"),
      v.literal("simplefinConnect"),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { userId, operation }) => {
    await requirePersonalWorkspace(ctx, userId);
    const result = await providerRateLimiter.limit(ctx, operation, {
      key: userId,
    });
    if (!result.ok)
      throw new ConvexError(
        "Too many bank requests. Wait a few minutes and try again.",
      );
    return null;
  },
});
const mediaMessages = {
  websiteLogoLookup:
    "Too many logo lookups right now; please try again in a few minutes.",
  receiptUpload:
    "Too many receipt uploads right now; please try again in a few minutes.",
  merchantLogoUpload:
    "Too many logo uploads right now; please try again in a few minutes.",
  dataImport: "Too many imports right now; please try again in a few minutes.",
  profilePhotoUpload:
    "Too many photo uploads right now; please try again in a few minutes.",
} as const;

export const reserveMedia = internalMutation({
  args: {
    userId: v.id("users"),
    operation: v.union(
      v.literal("websiteLogoLookup"),
      v.literal("receiptUpload"),
      v.literal("merchantLogoUpload"),
      v.literal("dataImport"),
      v.literal("profilePhotoUpload"),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { userId, operation }) => {
    const result = await providerRateLimiter.limit(ctx, operation, {
      key: userId,
    });
    if (!result.ok) throw new ConvexError(mediaMessages[operation]);
    return null;
  },
});
export const webhookBudget = internalMutation({
  args: { address: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { address }) => {
    if (
      !(
        await providerRateLimiter.limit(ctx, "webhookAddress", { key: address })
      ).ok
    )
      return false;
    return (await providerRateLimiter.limit(ctx, "webhookGlobal")).ok;
  },
});
