import { v } from "convex/values";
export const bankProvider = v.union(
  v.literal("simplefin"),
  v.literal("lunchflow"),
);
export type BankProvider = "simplefin" | "lunchflow";
export const connectionAttention = v.union(
  v.literal("reconnect"),
  v.literal("wait"),
  v.literal("admin"),
);
export type ConnectionAttention = "reconnect" | "wait" | "admin";
export const providerName = (provider: BankProvider = "simplefin") =>
  provider === "lunchflow" ? "Lunch Flow" : "SimpleFIN";
