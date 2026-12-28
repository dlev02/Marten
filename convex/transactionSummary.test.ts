/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
const modules = import.meta.glob("./**/*.ts");

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { name: "Fictional QA" });
    const other = await ctx.db.insert("users", { name: "Other owner" });
    const accountId = await ctx.db.insert("accounts", {
      userId,
      name: "Fictional checking",
      institution: "Sample",
      mask: "0000",
      kind: "cash",
      subtype: "checking",
      balanceCents: 0,
      currency: "USD",
      hidden: false,
      excludeNetWorth: false,
      closed: false,
      manual: true,
      updatedAt: 0,
    });
    const groupId = await ctx.db.insert("groups", {
      userId,
      name: "Expenses",
      kind: "expense",
      order: 0,
    });
    const category = (name: string, order: number) =>
      ctx.db.insert("categories", {
        userId,
        groupId,
        name,
        emoji: "S",
        enabled: true,
        order,
      });
    const groceries = await category("Groceries", 0);
    const dining = await category("Dining", 1);
    const merchantId = await ctx.db.insert("merchants", {
      userId,
      name: "Fictional market",
      normalizedName: "fictional market",
      color: "#123456",
      transactionCount: 0,
    });
    const insert = (
      owner: typeof userId,
      fields: {
        date: string;
        amountCents: number;
        categoryId: typeof groceries;
        reviewed?: boolean;
        hidden?: boolean;
        removedFromBank?: boolean;
        splits?: { categoryId: typeof groceries; amountCents: number }[];
      },
    ) =>
      ctx.db.insert("transactions", {
        userId: owner,
        accountId,
        merchantId,
        originalName: "Fictional market",
        notes: "",
        tagIds: [],
        pending: false,
        source: "manual",
        searchText: "fictional market",
        updatedAt: 0,
        editedFields: [],
        reviewed: true,
        hidden: false,
        splits: [],
        ...fields,
      });
    await insert(userId, {
      date: "2026-09-02",
      amountCents: 4200,
      categoryId: groceries,
      reviewed: false,
    });
    await insert(userId, {
      date: "2026-09-10",
      amountCents: 1800,
      categoryId: dining,
    });
    // A split with a groceries share matches the category filter.
    await insert(userId, {
      date: "2026-09-12",
      amountCents: 3000,
      categoryId: dining,
      splits: [
        { categoryId: groceries, amountCents: 1000 },
        { categoryId: dining, amountCents: 2000 },
      ],
    });
    await insert(userId, {
      date: "2026-08-30",
      amountCents: 999,
      categoryId: groceries,
    });
    await insert(userId, {
      date: "2026-09-15",
      amountCents: 500,
      categoryId: groceries,
      removedFromBank: true,
    });
    await insert(other, {
      date: "2026-09-05",
      amountCents: 7777,
      categoryId: groceries,
    });
    return { userId, groceries };
  });
  return { t, ids };
}

test("the transactions summary totals exactly the filtered rows", async () => {
  const { t, ids } = await fixture();
  const alice = t.withIdentity({ subject: ids.userId });
  const september = { from: "2026-09-01", to: "2026-09-30" };

  const recent = await alice.query(api.transactions.list, {
    ...september,
    paginationOpts: { cursor: null, numItems: 1 },
  });
  expect(recent.page.map((row) => row.date)).toEqual(["2026-09-12"]);
  expect(
    await alice.query(api.transactions.reportSummary, {
      ...september,
      categoryId: ids.groceries,
      groupBy: "category",
    }),
  ).toMatchObject({ count: 2, expense: 5200 });
  expect(await alice.query(api.transactions.summary, september)).toEqual({
    count: 3,
    totalCents: 9000,
    unreviewed: 1,
    complete: true,
  });
  expect(
    await alice.query(api.transactions.summary, {
      ...september,
      categoryId: ids.groceries,
    }),
  ).toMatchObject({ count: 2, totalCents: 7200 });
  expect(
    await alice.query(api.transactions.summary, {
      ...september,
      review: "unreviewed",
      minCents: 4000,
    }),
  ).toMatchObject({ count: 1, totalCents: 4200, unreviewed: 1 });
  // No date range covers the whole history, still only the owner's rows.
  expect(await alice.query(api.transactions.summary, {})).toMatchObject({
    count: 4,
    totalCents: 9999,
  });
});

test("reportSummary, reportDrilldown, and server-side list filters/sort match finance rules", async () => {
  const { t, ids } = await fixture();
  const alice = t.withIdentity({ subject: ids.userId });
  const extra = await t.run(async (ctx) => {
    const incomeGroup = await ctx.db.insert("groups", {
      userId: ids.userId,
      name: "Income",
      kind: "income",
      order: 1,
    });
    const transferGroup = await ctx.db.insert("groups", {
      userId: ids.userId,
      name: "Transfers",
      kind: "transfer",
      order: 2,
    });
    const paycheck = await ctx.db.insert("categories", {
      userId: ids.userId,
      groupId: incomeGroup,
      name: "Paycheck",
      emoji: "$",
      enabled: true,
      order: 0,
    });
    const transfer = await ctx.db.insert("categories", {
      userId: ids.userId,
      groupId: transferGroup,
      name: "Transfer",
      emoji: "T",
      enabled: true,
      order: 0,
    });
    const account = (
      await ctx.db
        .query("accounts")
        .withIndex("by_userId", (q) => q.eq("userId", ids.userId))
        .first()
    )!;
    const merchant = (
      await ctx.db
        .query("merchants")
        .withIndex("by_userId", (q) => q.eq("userId", ids.userId))
        .first()
    )!;
    const insertTx = (fields: {
      date: string;
      amountCents: number;
      categoryId: typeof paycheck;
      pending?: boolean;
      hidden?: boolean;
      attachmentCount?: number;
    }) =>
      ctx.db.insert("transactions", {
        userId: ids.userId,
        accountId: account._id,
        merchantId: merchant._id,
        originalName: "Fictional market",
        notes: "",
        tagIds: [],
        pending: false,
        source: "manual",
        searchText: "fictional market",
        updatedAt: 0,
        editedFields: [],
        reviewed: true,
        hidden: false,
        splits: [],
        ...fields,
      });
    await insertTx({
      date: "2026-09-01",
      amountCents: -20000,
      categoryId: paycheck,
    });
    await insertTx({
      date: "2026-09-03",
      amountCents: 5000,
      categoryId: transfer,
    });
    await insertTx({
      date: "2026-09-04",
      amountCents: 1500,
      categoryId: ids.groceries,
      pending: true,
    });
    await insertTx({
      date: "2026-09-05",
      amountCents: 2500,
      categoryId: ids.groceries,
      hidden: true,
      attachmentCount: 1,
    });
    return { merchantId: merchant._id };
  });

  // Server-side reportSummary computes primary period + wider timeline in one query.
  const report = await alice.query(api.transactions.reportSummary, {
    from: "2026-09-01",
    to: "2026-09-30",
    timelineFrom: "2026-08-01",
    timelineTo: "2026-09-30",
    groupBy: "category",
  });
  expect(report).toMatchObject({
    income: 20000,
    expense: 9000,
    savings: 11000,
    count: 7,
    complete: true,
  });
  expect(report.rate).toBeCloseTo(55, 6);
  expect(report.spending.map((r) => [r.name, r.value, r.count])).toEqual([
    ["Groceries", 5200, 2],
    ["Dining", 3800, 2],
  ]);
  expect(report.timelineMonths.map((m) => [m.month, m.expense])).toEqual([
    ["2026-08", 999],
    ["2026-09", 9000],
  ]);

  // reportDrilldown returns split-adjusted entries matching the breakdown row.
  const drill = await alice.query(api.transactions.reportDrilldown, {
    from: "2026-09-01",
    to: "2026-09-30",
    groupBy: "category",
    rowId: `expense:${ids.groceries}`,
  });
  expect(drill.complete).toBe(true);
  expect(drill.entries.map((e) => [e.tx.date, e.amountCents])).toEqual([
    ["2026-09-12", 1000],
    ["2026-09-02", 4200],
  ]);

  // Merchant grouping & drilldown resolve merchant names and narrow via merchant index.
  const byMerchant = await alice.query(api.transactions.reportSummary, {
    from: "2026-09-01",
    to: "2026-09-30",
    groupBy: "merchant",
  });
  expect(byMerchant.spending[0]).toMatchObject({
    id: `expense:${extra.merchantId}`,
    name: "Fictional market",
    value: 9000,
  });

  // Server-side list filtering (including splits, receipts, minCents) and oldest sort.
  const oldestGroceries = await alice.query(api.transactions.list, {
    paginationOpts: { cursor: null, numItems: 50 },
    from: "2026-08-01",
    to: "2026-09-30",
    categoryId: ids.groceries,
    visibility: "visible",
    sort: "oldest",
  });
  expect(oldestGroceries.page.map((tx) => tx.date)).toEqual([
    "2026-08-30",
    "2026-09-02",
    "2026-09-04",
    "2026-09-12",
  ]);
  const receiptOnly = await alice.query(api.transactions.list, {
    paginationOpts: { cursor: null, numItems: 50 },
    receipts: true,
  });
  expect(receiptOnly.page).toHaveLength(1);
  expect(receiptOnly.page[0].date).toBe("2026-09-05");
});
