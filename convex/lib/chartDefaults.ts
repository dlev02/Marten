import { v } from "convex/values";
const breakdownChart = v.union(
  v.literal("bar"),
  v.literal("donut"),
  v.literal("treemap"),
);
export const chartDefaults = v.object({
  spending: breakdownChart,
  income: breakdownChart,
  cashflow: v.union(breakdownChart, v.literal("sankey")),
});
export const defaultCharts = {
  spending: "bar",
  income: "bar",
  cashflow: "sankey",
} as const;

/** Twelve calm hues; neighbors differ in hue and lightness so long breakdowns stay readable. */
export const chartColors = [
  "#00a3bd",
  "#fa855e",
  "#71b9a0",
  "#7ca2cf",
  "#b5a1ce",
  "#e4b869",
  "#cda694",
  "#959d93",
  "#4d7fa3",
  "#d9788a",
  "#9fb85f",
  "#8f7fb8",
] as const;
