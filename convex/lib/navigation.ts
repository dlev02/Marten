import { v } from "convex/values";

/** Canonical main-navigation page IDs, in their default order. */
export const navPageIds = [
  "dashboard",
  "accounts",
  "transactions",
  "cash-flow",
  "reports",
  "recurring",
  "investments",
  "forecast",
  "credit-scores",
] as const;
export type NavPageId = (typeof navPageIds)[number];

export const navigationItem = v.object({
  id: v.string(),
  visible: v.boolean(),
});
