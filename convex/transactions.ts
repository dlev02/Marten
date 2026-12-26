import type { UserRead } from "./lib/access";
import type { Infer } from "convex/values";
import { v, ConvexError } from "convex/values";
import {
  paginationOptsValidator,
  paginationResultValidator,
  type FilterBuilder,
  type IndexRangeBuilder,
} from "convex/server";
import type { DataModel } from "./_generated/dataModel";
import { api, internal } from "./_generated/api";
import { internalMutation, type MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import schema from "./schema";
import {
  userQuery,
  userMutation,
  userAction,
  owned,
  text,
  date,
} from "./lib/access";
import { transactionFields } from "./validators";
import {
  matchesTransactionFilters,
  transactionFilterFields,
  type TransactionFilters,
} from "./lib/transactionFilters";
import {
  changeMerchantCount,
  flushMerchantCountDeltas,
  type MerchantCountDeltas,
  findMatchingTransaction,
  MATCH_WINDOW_DAYS,
  shiftDate,
  insertTransaction,
  loadRuleContext,
  type VerifiedRefs,
  createVerifiedRefs,
  rememberOwnedMerchant,
  refreshSearch,
  unionTags,
  validateTransaction,
  type UserWrite,
  type TransactionFields,
  describeTransactionChange,
} from "./lib/transactions";
import type { Id } from "./_generated/dataModel";
import { entries, normalize } from "./lib/finance";
import { chartColors } from "./lib/chartDefaults";
import {
  type RecurringInput,
  saveRecurringForUser,
  schedulesForUser,
} from "./recurring";
import {
  deleteMerchantAliases,
  findMerchantByName,
} from "./lib/merchantAliases";
import { matchesRecurringCriteria } from "./lib/recurring";
import { recurringFields } from "./validators";

const patchValidator = v.object(transactionFields).partial();
const listArgs = {
  paginationOpts: paginationOptsValidator,
  from: v.optional(v.string()),
  to: v.optional(v.string()),
  search: v.optional(v.string()),
  accountId: v.optional(v.id("accounts")),
  merchantId: v.optional(v.id("merchants")),
  sort: v.optional(v.union(v.literal("newest"), v.literal("oldest"))),
  ...transactionFilterFields,
};
const transactionListInput = v.object(listArgs);
type TransactionRange = Omit<
  Infer<typeof transactionListInput>,
  "paginationOpts"
>;
async function checkRange(ctx: UserRead, args: TransactionRange) {
  if (args.from) date(args.from);
  if (args.to) date(args.to);
  if (args.accountId) await owned(ctx, args.accountId);
  if (args.merchantId) await owned(ctx, args.merchantId);
  if (args.categoryId) await owned(ctx, args.categoryId);
  if (args.tagId) await owned(ctx, args.tagId);
}
function dateBounds(
  q: Pick<IndexRangeBuilder<Doc<"transactions">, ["date"]>, "gte">,
  from?: string,
  to?: string,
) {
  return q.gte("date", from ?? "0000").lte("date", to ?? "9999");
}
/** Date-ordered index range for the list; search is handled separately. */
function rangeQuery(ctx: UserRead, args: TransactionRange) {
  const transactions = ctx.db.query("transactions");
  const { accountId, source, merchantId, from, to } = args;
  const range = () => {
    if (accountId && source) {
      return transactions.withIndex(
        "by_userId_and_source_and_accountId_and_date",
        (q) =>
          dateBounds(
            q
              .eq("userId", ctx.userId)
              .eq("source", source as Doc<"transactions">["source"])
              .eq("accountId", accountId),
            from,
            to,
          ),
      );
    }
    if (accountId) {
      return transactions.withIndex("by_userId_and_accountId_and_date", (q) =>
        dateBounds(
          q.eq("userId", ctx.userId).eq("accountId", accountId),
          from,
          to,
        ),
      );
    }
    if (merchantId) {
      return transactions.withIndex("by_userId_and_merchantId_and_date", (q) =>
        dateBounds(
          q.eq("userId", ctx.userId).eq("merchantId", merchantId),
          from,
          to,
        ),
      );
    }
    return transactions.withIndex("by_userId_and_date", (q) =>
      dateBounds(q.eq("userId", ctx.userId), from, to),
    );
  };
  return range().order(args.sort === "oldest" ? "asc" : "desc");
}
function searchQuery(ctx: UserRead, search: string) {
  return ctx.db
    .query("transactions")
    .withSearchIndex("search_text", (q) =>
      q.search("searchText", search).eq("userId", ctx.userId),
    );
}
/** Search results are not range-limited by the index, so check every bound. */
function inRange(tx: Doc<"transactions">, args: TransactionRange) {
  return (
    !("removedFromBank" in tx && tx.removedFromBank) &&
    (!args.accountId || tx.accountId === args.accountId) &&
    (!args.merchantId || tx.merchantId === args.merchantId) &&
    (!args.from || tx.date >= args.from) &&
    (!args.to || tx.date <= args.to)
  );
}
/**
 * Review filters the agent tools add to the list. They are not index fields,
 * so a filtered page reads a bounded slice of history and may come back short
 * with a cursor rather than scanning everything in one query.
 */
export type TransactionReviewFilters = {
  reviewed?: boolean;
  pending?: boolean;
  hidden?: boolean;
  source?: Doc<"transactions">["source"];
  /** Epoch milliseconds; rows imported or edited at or after this time. */
  updatedSince?: number;
  /** Matches the main category or any split line. */
  categoryIds?: Id<"categories">[];
  tagId?: Id<"tags">;
};
/** Rows one filtered page may scan before returning what it found so far. */
const FILTERED_SCAN_ROWS = 2000;
function hasReviewFilters(filters?: TransactionReviewFilters) {
  return (
    !!filters && Object.values(filters).some((value) => value !== undefined)
  );
}
/** The exact predicate, applied to every returned row. */
function matchesReviewFilters(
  tx: Doc<"transactions">,
  filters: TransactionReviewFilters,
) {
  return (
    (filters.reviewed === undefined || tx.reviewed === filters.reviewed) &&
    (filters.pending === undefined || tx.pending === filters.pending) &&
    (filters.hidden === undefined || tx.hidden === filters.hidden) &&
    (filters.source === undefined || tx.source === filters.source) &&
    (filters.updatedSince === undefined ||
      tx.updatedAt >= filters.updatedSince) &&
    (!filters.categoryIds ||
      filters.categoryIds.includes(tx.categoryId) ||
      tx.splits.some((split) =>
        filters.categoryIds!.includes(split.categoryId),
      )) &&
    (!filters.tagId || tx.tagIds.includes(filters.tagId))
  );
}
function hasTransactionFilters(filters: TransactionFilters) {
  return (
    !!filters.receipts ||
    filters.categoryId !== undefined ||
    filters.tagId !== undefined ||
    filters.review !== undefined ||
    filters.visibility !== undefined ||
    filters.source !== undefined ||
    filters.minCents !== undefined ||
    filters.maxCents !== undefined
  );
}
/**
 * The same predicates in the database, so a filtered page fills with matches
 * instead of returning mostly-empty pages. Array membership cannot be
 * expressed here, so split and tag filters only skip rows with no splits or
 * tags; the exact checks on the page finish the job.
 */
function listPrefilter(
  q: FilterBuilder<DataModel["transactions"]>,
  args: TransactionRange,
  filters?: TransactionReviewFilters,
) {
  const parts = [q.neq(q.field("removedFromBank"), true)];
  // rangeQuery uses accountId's index when both accountId and merchantId are set.
  if (args.accountId && args.merchantId)
    parts.push(q.eq(q.field("merchantId"), args.merchantId));
  if (args.receipts) parts.push(q.gt(q.field("attachmentCount"), 0));
  if (args.categoryId)
    parts.push(
      q.or(
        q.eq(q.field("categoryId"), args.categoryId),
        q.neq(q.field("splits"), []),
      ),
    );
  if (args.tagId) parts.push(q.neq(q.field("tagIds"), []));
  if (args.review !== undefined)
    parts.push(q.eq(q.field("reviewed"), args.review === "reviewed"));
  if (args.visibility !== undefined)
    parts.push(q.eq(q.field("hidden"), args.visibility === "hidden"));
  if (args.source !== undefined)
    parts.push(q.eq(q.field("source"), args.source));
  if (args.minCents !== undefined)
    parts.push(q.gte(q.field("amountCents"), args.minCents));
  if (args.maxCents !== undefined)
    parts.push(q.lte(q.field("amountCents"), args.maxCents));
  if (filters) {
    if (filters.reviewed !== undefined)
      parts.push(q.eq(q.field("reviewed"), filters.reviewed));
    if (filters.pending !== undefined)
      parts.push(q.eq(q.field("pending"), filters.pending));
    if (filters.hidden !== undefined)
      parts.push(q.eq(q.field("hidden"), filters.hidden));
    if (filters.source !== undefined)
      parts.push(q.eq(q.field("source"), filters.source));
    if (filters.updatedSince !== undefined)
      parts.push(q.gte(q.field("updatedAt"), filters.updatedSince));
    if (filters.categoryIds)
      parts.push(
        q.or(
          ...filters.categoryIds.map((id) => q.eq(q.field("categoryId"), id)),
          q.neq(q.field("splits"), []),
        ),
      );
    if (filters.tagId) parts.push(q.neq(q.field("tagIds"), []));
  }
  return q.and(...parts);
}
export async function listTransactionsForUser(
  ctx: UserRead,
  args: Infer<typeof transactionListInput>,
  filters?: TransactionReviewFilters,
) {
  if (args.paginationOpts.numItems > 200)
    throw new ConvexError("Load at most 200 transactions at a time.");
  await checkRange(ctx, args);
  if (filters?.tagId) await owned(ctx, filters.tagId);
  for (const id of filters?.categoryIds ?? []) await owned(ctx, id);
  const search = args.search?.trim();
  const txFiltered = hasTransactionFilters(args);
  const reviewFiltered = hasReviewFilters(filters);
  const prefiltered =
    txFiltered || reviewFiltered || (!!args.accountId && !!args.merchantId);
  const result = search
    ? await searchQuery(ctx, search).paginate(args.paginationOpts)
    : prefiltered
      ? await rangeQuery(ctx, args)
          .filter((q) => listPrefilter(q, args, filters))
          .paginate({
            ...args.paginationOpts,
            maximumRowsRead: FILTERED_SCAN_ROWS,
          })
      : await rangeQuery(ctx, args).paginate(args.paginationOpts);
  return {
    ...result,
    page: result.page.filter(
      (tx) =>
        inRange(tx, args) &&
        (!txFiltered || matchesTransactionFilters(tx, args)) &&
        (!reviewFiltered || matchesReviewFilters(tx, filters!)),
    ),
  };
}
const SEARCH_SUMMARY_LIMIT = 1024;
/** Stop well short of the query limits and report a partial total instead. */
const SUMMARY_READ_RESERVE = { documents: 1000, bytes: 1_000_000 };
/**
 * Total and review count for the Transactions page filters, computed in one
 * server read so the page can show them without loading every row.
 */
export const summary = userQuery({
  args: {
    from: listArgs.from,
    to: listArgs.to,
    search: listArgs.search,
    accountId: listArgs.accountId,
    merchantId: listArgs.merchantId,
    ...transactionFilterFields,
  },
  returns: v.object({
    count: v.number(),
    totalCents: v.number(),
    unreviewed: v.number(),
    complete: v.boolean(),
  }),
  handler: async (ctx, args) => {
    await checkRange(ctx, args);
    const result = { count: 0, totalCents: 0, unreviewed: 0, complete: true };
    const add = (tx: Doc<"transactions">) => {
      if (!inRange(tx, args) || !matchesTransactionFilters(tx, args)) return;
      result.count++;
      result.totalCents += tx.amountCents;
      if (!tx.reviewed) result.unreviewed++;
    };
    const search = args.search?.trim();
    if (search) {
      const found = await searchQuery(ctx, search).take(SEARCH_SUMMARY_LIMIT);
      found.forEach(add);
      result.complete = found.length < SEARCH_SUMMARY_LIMIT;
      return result;
    }
    let scanned = 0;
    for await (const tx of rangeQuery(ctx, args)) {
      add(tx);
      if (++scanned % 250 !== 0) continue;
      const metrics = await ctx.meta.getTransactionMetrics();
      if (
        metrics.documentsRead.remaining < SUMMARY_READ_RESERVE.documents ||
        metrics.bytesRead.remaining < SUMMARY_READ_RESERVE.bytes
      ) {
        result.complete = false;
        break;
      }
    }
    return result;
  },
});
export const list = userQuery({
  args: listArgs,
  returns: paginationResultValidator(schema.doc("transactions")),
  handler: listTransactionsForUser,
});
const reportGroupBy = v.union(
  v.literal("category"),
  v.literal("group"),
  v.literal("merchant"),
);
const breakdownRowValidator = v.object({
  id: v.string(),
  name: v.string(),
  emoji: v.string(),
  value: v.number(),
  count: v.number(),
  color: v.string(),
});
const reportMonthValidator = v.object({
  month: v.string(),
  label: v.string(),
  income: v.number(),
  expense: v.number(),
  savings: v.number(),
});
const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
const shortMonthLabel = (month: string) =>
  MONTH_LABELS[Number(month.slice(5, 7)) - 1] ?? month;
const DRILLDOWN_LIMIT = 2000;
/**
 * Report and cash-flow totals aggregated on the server in one pass, so
 * Dashboard, Cash Flow, and Reports never download thousands of transactions
 * page by page. Optional timeline bounds let Dashboard and Cash Flow compute
 * the current period breakdown and multi-period trend together in one read.
 */
export const reportSummary = userQuery({
  args: {
    from: v.string(),
    to: v.string(),
    timelineFrom: v.optional(v.string()),
    timelineTo: v.optional(v.string()),
    groupBy: v.optional(reportGroupBy),
    accountId: v.optional(v.id("accounts")),
    categoryId: v.optional(v.id("categories")),
    merchantId: v.optional(v.id("merchants")),
    tagId: v.optional(v.id("tags")),
  },
  returns: v.object({
    income: v.number(),
    expense: v.number(),
    savings: v.number(),
    rate: v.number(),
    count: v.number(),
    complete: v.boolean(),
    spending: v.array(breakdownRowValidator),
    earnings: v.array(breakdownRowValidator),
    months: v.array(reportMonthValidator),
    timelineMonths: v.array(reportMonthValidator),
  }),
  handler: async (ctx, args) => {
    await checkRange(ctx, args);
    if (args.timelineFrom) date(args.timelineFrom);
    if (args.timelineTo) date(args.timelineTo);
    if (args.from > args.to)
      return {
        income: 0,
        expense: 0,
        savings: 0,
        rate: 0,
        count: 0,
        complete: true,
        spending: [],
        earnings: [],
        months: [],
        timelineMonths: [],
      };
    const [groupDocs, categoryDocs] = await Promise.all([
      ctx.db
        .query("groups")
        .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
        .take(201),
      ctx.db
        .query("categories")
        .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
        .take(501),
    ]);
    const groupById = new Map(groupDocs.map((g) => [g._id, g]));
    const categoryById = new Map(categoryDocs.map((c) => [c._id, c]));
    const tlFrom = args.timelineFrom ?? args.from;
    const tlTo = args.timelineTo ?? args.to;
    const separateTimeline = tlFrom !== args.from || tlTo !== args.to;
    const scanFrom = tlFrom < args.from ? tlFrom : args.from;
    const scanTo = tlTo > args.to ? tlTo : args.to;
    const scanArgs: TransactionRange = {
      from: scanFrom,
      to: scanTo,
      accountId: args.accountId,
      merchantId: args.merchantId,
    };
    const groupBy = args.groupBy ?? "category";
    type MonthRow = {
      month: string;
      label: string;
      income: number;
      expense: number;
      savings: number;
    };
    const months = new Map<string, MonthRow>();
    const timelineMonths = separateTimeline
      ? new Map<string, MonthRow>()
      : months;
    const addMonth = (
      target: Map<string, MonthRow>,
      month: string,
      isIncome: boolean,
      amountCents: number,
    ) => {
      let row = target.get(month);
      if (!row) {
        row = {
          month,
          label: shortMonthLabel(month),
          income: 0,
          expense: 0,
          savings: 0,
        };
        target.set(month, row);
      }
      if (isIncome) row.income -= amountCents;
      else row.expense += amountCents;
      row.savings = row.income - row.expense;
    };
    const breakdown = new Map<
      string,
      {
        id: string;
        rawId: string;
        name: string;
        emoji: string;
        value: number;
        count: number;
        color: string;
      }
    >();
    const merchantIds = new Set<Id<"merchants">>();
    let income = 0,
      expense = 0,
      count = 0,
      complete = true,
      scanned = 0;
    for await (const tx of rangeQuery(ctx, scanArgs)) {
      if (
        inRange(tx, scanArgs) &&
        (!args.tagId || tx.tagIds.includes(args.tagId))
      ) {
        const inPrimary = tx.date >= args.from && tx.date <= args.to;
        const inTimeline = tx.date >= tlFrom && tx.date <= tlTo;
        if (inPrimary) count++;
        if (inPrimary || inTimeline) {
          for (const entry of entries(tx)) {
            if (args.categoryId && entry.categoryId !== args.categoryId)
              continue;
            const category = categoryById.get(entry.categoryId);
            const categoryGroup = category && groupById.get(category.groupId);
            if (!categoryGroup || categoryGroup.kind === "transfer") continue;
            const month = entry.date.slice(0, 7);
            const isIncome = categoryGroup.kind === "income";
            if (inTimeline && separateTimeline)
              addMonth(timelineMonths, month, isIncome, entry.amountCents);
            if (!inPrimary) continue;
            addMonth(months, month, isIncome, entry.amountCents);
            if (isIncome) income -= entry.amountCents;
            else expense += entry.amountCents;
            const rawId =
              groupBy === "merchant"
                ? entry.merchantId
                : groupBy === "group"
                  ? categoryGroup._id
                  : entry.categoryId;
            const key = `${categoryGroup.kind}:${rawId}`;
            const previous = breakdown.get(key);
            if (previous) {
              previous.value += isIncome
                ? -entry.amountCents
                : entry.amountCents;
              previous.count += 1;
            } else {
              if (groupBy === "merchant") merchantIds.add(entry.merchantId);
              const colorIndex = breakdown.size % chartColors.length;
              breakdown.set(key, {
                id: key,
                rawId,
                name:
                  groupBy === "merchant"
                    ? "Unknown merchant"
                    : groupBy === "group"
                      ? categoryGroup.name
                      : (category?.name ?? "Uncategorized"),
                emoji: groupBy === "merchant" ? "" : (category?.emoji ?? ""),
                value: isIncome ? -entry.amountCents : entry.amountCents,
                count: 1,
                color: `var(--report-chart-${colorIndex + 1}, ${chartColors[colorIndex]})`,
              });
            }
          }
        }
      }
      if (++scanned % 250 !== 0) continue;
      const metrics = await ctx.meta.getTransactionMetrics();
      const docReserve =
        SUMMARY_READ_RESERVE.documents +
        (groupBy === "merchant" ? merchantIds.size : 0);
      if (
        metrics.documentsRead.remaining < docReserve ||
        metrics.bytesRead.remaining < SUMMARY_READ_RESERVE.bytes
      ) {
        complete = false;
        break;
      }
    }
    if (groupBy === "merchant" && merchantIds.size > 0) {
      const merchantDocs = await Promise.all(
        [...merchantIds].map((id) => ctx.db.get(id)),
      );
      const merchantNames = new Map<string, string>();
      for (const merchant of merchantDocs)
        if (merchant && merchant.userId === ctx.userId)
          merchantNames.set(merchant._id, merchant.name);
      for (const row of breakdown.values())
        row.name = merchantNames.get(row.rawId) ?? "Unknown merchant";
    }
    const toRows = (prefix: string) =>
      [...breakdown.values()]
        .filter((row) => row.id.startsWith(prefix))
        .sort((a, b) => b.value - a.value)
        .map(({ rawId: _rawId, ...row }) => row);
    const sortMonths = (source: Map<string, MonthRow>) =>
      [...source.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, row]) => row);
    const sortedMonths = sortMonths(months);
    return {
      income,
      expense,
      savings: income - expense,
      rate: income > 0 ? ((income - expense) / income) * 100 : 0,
      count,
      complete,
      spending: toRows("expense:"),
      earnings: toRows("income:"),
      months: sortedMonths,
      timelineMonths: separateTimeline
        ? sortMonths(timelineMonths)
        : sortedMonths,
    };
  },
});
/**
 * Transactions behind one breakdown row, loaded on demand when a user clicks
 * a row in Cash Flow or Reports. Uses the same entry and split rules as
 * `reportSummary`.
 */
export const reportDrilldown = userQuery({
  args: {
    from: v.string(),
    to: v.string(),
    groupBy: reportGroupBy,
    rowId: v.string(),
    accountId: v.optional(v.id("accounts")),
    categoryId: v.optional(v.id("categories")),
    merchantId: v.optional(v.id("merchants")),
    tagId: v.optional(v.id("tags")),
  },
  returns: v.object({
    entries: v.array(
      v.object({
        tx: schema.doc("transactions"),
        amountCents: v.number(),
      }),
    ),
    complete: v.boolean(),
  }),
  handler: async (ctx, args) => {
    await checkRange(ctx, args);
    if (args.from > args.to) return { entries: [], complete: true };
    const [groupDocs, categoryDocs] = await Promise.all([
      ctx.db
        .query("groups")
        .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
        .take(201),
      ctx.db
        .query("categories")
        .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
        .take(501),
    ]);
    const groupById = new Map(groupDocs.map((g) => [g._id, g]));
    const categoryById = new Map(categoryDocs.map((c) => [c._id, c]));
    let merchantId = args.merchantId;
    if (args.groupBy === "merchant" && !merchantId) {
      const separator = args.rowId.indexOf(":");
      const targetId =
        separator >= 0
          ? ctx.db.normalizeId("merchants", args.rowId.slice(separator + 1))
          : null;
      if (targetId) {
        const merchant = await ctx.db.get(targetId);
        if (!merchant || merchant.userId !== ctx.userId)
          return { entries: [], complete: true };
        merchantId = targetId;
      }
    }
    const scanArgs: TransactionRange = {
      from: args.from,
      to: args.to,
      accountId: args.accountId,
      merchantId,
    };
    const result: { tx: Doc<"transactions">; amountCents: number }[] = [];
    let complete = true,
      scanned = 0;
    for await (const tx of rangeQuery(ctx, scanArgs)) {
      if (
        inRange(tx, scanArgs) &&
        (!args.tagId || tx.tagIds.includes(args.tagId))
      ) {
        let amountCents = 0,
          matched = false;
        for (const entry of entries(tx)) {
          if (args.categoryId && entry.categoryId !== args.categoryId) continue;
          const category = categoryById.get(entry.categoryId);
          const categoryGroup = category && groupById.get(category.groupId);
          if (!categoryGroup || categoryGroup.kind === "transfer") continue;
          const id =
            args.groupBy === "merchant"
              ? entry.merchantId
              : args.groupBy === "group"
                ? categoryGroup._id
                : entry.categoryId;
          if (`${categoryGroup.kind}:${id}` !== args.rowId) continue;
          matched = true;
          amountCents +=
            categoryGroup.kind === "income"
              ? -entry.amountCents
              : entry.amountCents;
        }
        if (matched) {
          if (result.length >= DRILLDOWN_LIMIT) {
            complete = false;
            break;
          }
          result.push({ tx, amountCents });
        }
      }
      if (++scanned % 250 !== 0) continue;
      const metrics = await ctx.meta.getTransactionMetrics();
      if (
        metrics.documentsRead.remaining < SUMMARY_READ_RESERVE.documents ||
        metrics.bytesRead.remaining < SUMMARY_READ_RESERVE.bytes
      ) {
        complete = false;
        break;
      }
    }
    return { entries: result, complete };
  },
});
/** Explicit history boundaries per account; never infer coverage across accounts. */
export const importedHistory = userQuery({
  args: {},
  returns: v.array(
    v.object({
      accountId: v.id("accounts"),
      accountName: v.string(),
      lastDate: v.string(),
    }),
  ),
  handler: async (ctx) => {
    const accounts = await ctx.db
      .query("accounts")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .take(201);
    if (accounts.length > 200)
      throw new ConvexError(
        "Review your imported history dates before connecting a bank.",
      );
    const histories = await Promise.all(
      accounts.map(async (account) => {
        const last = await ctx.db
          .query("transactions")
          .withIndex("by_userId_and_source_and_accountId_and_date", (q) =>
            q
              .eq("userId", ctx.userId)
              .eq("source", "csv")
              .eq("accountId", account._id),
          )
          .order("desc")
          .first();
        return last
          ? {
              accountId: account._id,
              accountName: account.name,
              lastDate: last.date,
            }
          : null;
      }),
    );
    return histories.filter(
      (row): row is NonNullable<typeof row> => row !== null,
    );
  },
});
export const detail = userQuery({
  args: { id: v.id("transactions") },
  returns: v.object({
    transaction: schema.doc("transactions"),
    attachments: v.array(schema.doc("attachments").omit("storageId")),
    activity: v.array(schema.doc("activity")),
  }),
  handler: async (ctx, { id }) => {
    const transaction = await owned(ctx, id);
    const attachments = await ctx.db
      .query("attachments")
      .withIndex("by_transactionId", (q) => q.eq("transactionId", id))
      .take(21);
    const activity = await ctx.db
      .query("activity")
      .withIndex("by_transactionId", (q) => q.eq("transactionId", id))
      .order("desc")
      .take(50);
    return {
      transaction,
      attachments: attachments.map(({ storageId: _storage, ...item }) => item),
      activity,
    };
  },
});
export async function updateOne(
  ctx: UserWrite,
  id: Id<"transactions">,
  patch: Partial<TransactionFields>,
) {
  return updateOwnedTransaction(ctx, await owned(ctx, id), patch);
}

export async function updateOwnedTransaction(
  ctx: UserWrite,
  tx: Doc<"transactions">,
  patch: Partial<TransactionFields>,
  merchantDeltas?: MerchantCountDeltas,
  verified = createVerifiedRefs(),
) {
  const id = tx._id;
  if (
    (tx.source === "plaid" ||
      tx.source === "simplefin" ||
      tx.source === "lunchflow") &&
    (patch.accountId !== undefined ||
      patch.amountCents !== undefined ||
      patch.date !== undefined ||
      patch.pending !== undefined ||
      patch.originalName !== undefined)
  )
    throw new ConvexError(
      "Bank amounts, dates, and accounts are managed by your connection.",
    );
  const next = { ...tx, ...patch };
  await validateTransaction(ctx, next, verified);
  await ctx.db.patch(id, {
    ...patch,
    referenceCommit: ctx.db.vars.commitTs,
    ...(patch.splits !== undefined ? { splitDraft: undefined } : {}),
    editedFields: [...new Set([...tx.editedFields, ...Object.keys(patch)])],
    searchText: await refreshSearch(ctx, next, verified),
    updatedAt: Date.now(),
  });
  if (!tx.removedFromBank)
    await changeMerchantCount(
      ctx,
      tx.merchantId,
      next.merchantId,
      merchantDeltas,
    );
  // History names only fields whose value changed, so a bulk "mark reviewed"
  // on an already-reviewed row does not claim it changed the review status.
  const changed = (Object.keys(patch) as (keyof TransactionFields)[]).filter(
    (field) => JSON.stringify(tx[field]) !== JSON.stringify(patch[field]),
  );
  if (changed.length)
    await ctx.db.insert("activity", {
      userId: ctx.userId,
      transactionId: id,
      message: describeTransactionChange(changed),
      ...(ctx.agent
        ? {
            actor: ctx.agent.name,
            ...(ctx.agent.grantId ? { grantId: ctx.agent.grantId } : {}),
          }
        : {}),
    });
}
export const update = userMutation({
  args: { id: v.id("transactions"), patch: patchValidator },
  returns: v.null(),
  handler: async (ctx, { id, patch }) => {
    await updateOne(ctx, id, patch);
    return null;
  },
});
export const create = userMutation({
  args: transactionFields,
  returns: v.id("transactions"),
  handler: (ctx, fields) => insertTransaction(ctx, fields, "manual"),
});
const { accountId: _cashOmitAccountId, ...cashTransactionFields } =
  transactionFields;
/**
 * Records a cash purchase in one step. Reuses any open manual Cash account,
 * or creates one excluded from net worth ($0 spending-only) so cash expenses
 * count in Cash Flow and Reports without drifting net worth.
 */
export const createCash = userMutation({
  args: cashTransactionFields,
  returns: v.object({
    transactionId: v.id("transactions"),
    accountId: v.id("accounts"),
  }),
  handler: async (ctx, fields) => {
    const accounts = await ctx.db
      .query("accounts")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .take(201);
    const existingCash =
      accounts.find(
        (a) =>
          a.manual &&
          !a.closed &&
          a.kind === "cash" &&
          a.subtype === "cash" &&
          normalize(a.name) === "cash",
      ) ??
      accounts.find(
        (a) => a.manual && !a.closed && a.kind === "cash" && a.subtype === "cash",
      );
    let accountId = existingCash?._id;
    if (!accountId) {
      if (accounts.length >= 200)
        throw new ConvexError("This workspace supports up to 200 accounts.");
      accountId = await ctx.db.insert("accounts", {
        userId: ctx.userId,
        name: "Cash",
        institution: "Cash",
        mask: "",
        kind: "cash",
        subtype: "cash",
        balanceCents: 0,
        currency: "USD",
        hidden: false,
        excludeNetWorth: true,
        closed: false,
        manual: true,
        updatedAt: Date.now(),
      });
    }
    // Convex mutations roll back atomically if validation throws, so an invalid
    // transaction never leaves an orphaned Cash account behind.
    const transactionId = await insertTransaction(
      ctx,
      { ...fields, accountId },
      "manual",
    );
    return { transactionId, accountId };
  },
});
export const bulkUpdate = userMutation({
  args: {
    ids: v.array(v.id("transactions")),
    patch: patchValidator,
    tagChange: v.optional(
      v.object({
        mode: v.union(
          v.literal("add"),
          v.literal("remove"),
          v.literal("replace"),
        ),
        ids: v.array(v.id("tags")),
      }),
    ),
    recurringFrequency: v.optional(recurringFields.frequency),
  },
  returns: v.number(),
  handler: async (ctx, { ids, patch, tagChange, recurringFrequency }) => {
    if (ids.length > 100)
      throw new ConvexError("Select at most 100 transactions.");
    const verified = createVerifiedRefs();
    if (tagChange) {
      if (tagChange.ids.length > 100)
        throw new ConvexError("Choose up to 100 tags.");
      for (const id of new Set(tagChange.ids)) {
        await owned(ctx, id);
        verified.verifiedIds.add(id);
      }
    }
    const schedules: RecurringInput[] = recurringFrequency
      ? await schedulesForUser(ctx)
      : [];
    const merchantDeltas: MerchantCountDeltas = new Map();
    for (const id of new Set(ids)) {
      const tx = await owned(ctx, id);
      const changes = { ...patch };
      if (tagChange)
        changes.tagIds =
          tagChange.mode === "add"
            ? [...new Set([...tx.tagIds, ...tagChange.ids])]
            : tagChange.mode === "remove"
              ? tx.tagIds.filter((id) => !tagChange.ids.includes(id))
              : [...new Set(tagChange.ids)];
      await updateOwnedTransaction(ctx, tx, changes, merchantDeltas, verified);
      if (recurringFrequency) {
        const next = { ...tx, ...changes };
        if (next.pending || next.hidden || next.removedFromBank)
          throw new ConvexError(
            "Choose visible, posted transactions to create recurring schedules.",
          );
        if (
          !schedules.some(
            (schedule) =>
              schedule.active &&
              schedule.frequency === recurringFrequency &&
              matchesRecurringCriteria(schedule, next),
          )
        ) {
          const schedule: RecurringInput = {
            merchantId: next.merchantId,
            accountId: next.accountId,
            categoryId: next.categoryId,
            amountCents: next.amountCents,
            amountToleranceCents: 0,
            frequency: recurringFrequency,
            nextDate: next.date,
            active: true,
            source: "manual",
            note: "",
          };
          await saveRecurringForUser(ctx, schedule, schedules.length);
          schedules.push(schedule);
        }
      }
    }
    await flushMerchantCountDeltas(ctx, merchantDeltas);
    return new Set(ids).size;
  },
});
/** Deletes one row with its receipts and activity; merchant counts stay accurate. */
export async function deleteTransactionRow(
  ctx: MutationCtx,
  tx: Doc<"transactions">,
  merchantDeltas?: MerchantCountDeltas,
) {
  const attachments = await ctx.db
    .query("attachments")
    .withIndex("by_transactionId", (q) => q.eq("transactionId", tx._id))
    .take(21);
  for (const a of attachments) {
    await ctx.storage.delete(a.storageId);
    await ctx.db.delete(a._id);
  }
  // Rows the bank withdrew were already taken out of the merchant's count.
  if (!tx.removedFromBank)
    await changeMerchantCount(ctx, tx.merchantId, null, merchantDeltas);
  await ctx.db.delete(tx._id);
  await ctx.scheduler.runAfter(0, internal.transactions.clearActivity, {
    transactionId: tx._id,
  });
}
async function removeOne(
  ctx: UserWrite,
  id: Id<"transactions">,
  merchantDeltas?: MerchantCountDeltas,
) {
  const tx = await owned(ctx, id);
  if (
    tx.source === "plaid" ||
    tx.source === "simplefin" ||
    tx.source === "lunchflow"
  )
    throw new ConvexError(
      "Hide a bank transaction to exclude it from reports.",
    );
  await deleteTransactionRow(ctx, tx, merchantDeltas);
}
async function investmentAccounts(ctx: UserRead) {
  const accounts = await ctx.db
    .query("accounts")
    .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
    .take(201);
  return accounts.filter((account) => account.kind === "investment");
}
const providerRows = (q: FilterBuilder<DataModel["transactions"]>) =>
  q.or(
    q.eq(q.field("source"), "plaid"),
    q.eq(q.field("source"), "simplefin"),
    q.eq(q.field("source"), "lunchflow"),
  );
/**
 * Bank-imported rows sitting in investment accounts: trades, dividends, sweeps.
 * Shown beside the investment activity preference so turning it off can offer
 * to remove what an earlier import already brought in.
 */
export const investmentActivity = userQuery({
  args: {},
  returns: v.object({ count: v.number(), capped: v.boolean() }),
  handler: async (ctx) => {
    let count = 0,
      capped = false;
    for (const account of await investmentAccounts(ctx)) {
      const rows = await ctx.db
        .query("transactions")
        .withIndex("by_userId_and_accountId_and_date", (q) =>
          q.eq("userId", ctx.userId).eq("accountId", account._id),
        )
        .filter(providerRows)
        .take(501);
      count += Math.min(rows.length, 500);
      if (rows.length > 500) capped = true;
    }
    return { count, capped };
  },
});
/**
 * Deletes a merchant that this removal emptied, unless a rule, recurring item
 * or saved report still points at it. Manually created merchants keep their
 * count and are never touched here.
 */
async function pruneEmptiedMerchants(
  ctx: UserWrite,
  merchantIds: Set<Id<"merchants">>,
) {
  let referenced: Set<Id<"merchants">> | null = null;
  for (const merchantId of merchantIds) {
    const merchant = await ctx.db.get(merchantId);
    if (!merchant || merchant.transactionCount > 0) continue;
    // Active counts exclude removed bank rows, which can be restored later.
    const anyRow = await ctx.db
      .query("transactions")
      .withIndex("by_userId_and_merchantId_and_date", (q) =>
        q.eq("userId", ctx.userId).eq("merchantId", merchantId),
      )
      .first();
    if (anyRow) continue;
    if (!referenced) {
      referenced = new Set();
      const [rules, recurring, reports] = await Promise.all([
        ctx.db
          .query("rules")
          .withIndex("by_userId_and_order", (q) => q.eq("userId", ctx.userId))
          .take(201),
        ctx.db
          .query("recurring")
          .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
          .take(501),
        ctx.db
          .query("savedReports")
          .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
          .take(101),
      ]);
      for (const rule of rules)
        if (rule.actions.merchantId) referenced.add(rule.actions.merchantId);
      for (const row of recurring) referenced.add(row.merchantId);
      for (const report of reports)
        if (report.merchantId) referenced.add(report.merchantId);
    }
    if (referenced.has(merchantId)) continue;
    if (merchant.logoStorageId)
      await ctx.storage.delete(merchant.logoStorageId);
    await deleteMerchantAliases(ctx, merchantId);
    await ctx.db.delete(merchantId);
  }
}
/**
 * Removes bank-imported investment activity in batches of 100 rows. Manual and
 * spreadsheet rows in the same accounts stay; merchants that only existed for
 * the removed trades go with them so the Merchants list is not cluttered.
 * The rows return through a later import once the preference is on again.
 */
export const removeInvestmentActivity = userMutation({
  args: {},
  returns: v.object({ done: v.boolean(), removed: v.number() }),
  handler: async (ctx) => {
    for (const account of await investmentAccounts(ctx)) {
      const rows = await ctx.db
        .query("transactions")
        .withIndex("by_userId_and_accountId_and_date", (q) =>
          q.eq("userId", ctx.userId).eq("accountId", account._id),
        )
        .filter(providerRows)
        .take(100);
      if (!rows.length) continue;
      const merchantDeltas: MerchantCountDeltas = new Map();
      const touched = new Set<Id<"merchants">>();
      for (const tx of rows) {
        await deleteTransactionRow(ctx, tx, merchantDeltas);
        touched.add(tx.merchantId);
      }
      await flushMerchantCountDeltas(ctx, merchantDeltas);
      await pruneEmptiedMerchants(ctx, touched);
      return { done: false, removed: rows.length };
    }
    return { done: true, removed: 0 };
  },
});
export const bulkRemove = userMutation({
  args: { ids: v.array(v.id("transactions")) },
  returns: v.number(),
  handler: async (ctx, { ids }) => {
    if (!ids.length || ids.length > 100)
      throw new ConvexError("Select 1 to 100 transactions.");
    const merchantDeltas: MerchantCountDeltas = new Map();
    for (const id of new Set(ids)) await removeOne(ctx, id, merchantDeltas);
    await flushMerchantCountDeltas(ctx, merchantDeltas);
    return new Set(ids).size;
  },
});
export const remove = userMutation({
  args: { id: v.id("transactions") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await removeOne(ctx, id);
    return null;
  },
});
export const clearActivity = internalMutation({
  args: { transactionId: v.id("transactions") },
  returns: v.null(),
  handler: async (ctx, { transactionId }) => {
    const rows = await ctx.db
      .query("activity")
      .withIndex("by_transactionId", (q) =>
        q.eq("transactionId", transactionId),
      )
      .take(100);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length === 100)
      await ctx.scheduler.runAfter(0, internal.transactions.clearActivity, {
        transactionId,
      });
    return null;
  },
});
export const importCsv = userMutation({
  args: {
    batchId: v.string(),
    rows: v.array(v.object({ key: v.string(), ...transactionFields })),
  },
  returns: v.object({ inserted: v.number(), skipped: v.number() }),
  handler: async (ctx, { batchId, rows }) => {
    text(batchId, 200);
    if (rows.length > 100)
      throw new ConvexError("Import at most 100 rows per batch.");
    let inserted = 0,
      skipped = 0;
    const merchantDeltas: MerchantCountDeltas = new Map();
    const verified = createVerifiedRefs();
    const ruleContext = await loadRuleContext(ctx);
    for (const { key, ...fields } of rows) {
      text(key, 200);
      const importKey = `${batchId}:${key}`;
      const existing = await ctx.db
        .query("transactions")
        .withIndex("by_userId_and_importKey", (q) =>
          q.eq("userId", ctx.userId).eq("importKey", importKey),
        )
        .unique();
      if (existing) {
        skipped++;
        continue;
      }
      await insertTransaction(
        ctx,
        fields,
        "csv",
        importKey,
        ruleContext,
        [],
        merchantDeltas,
        verified,
      );
      inserted++;
    }
    await flushMerchantCountDeltas(ctx, merchantDeltas);
    return { inserted, skipped };
  },
});
const TAG_COLORS = [
  "#648981",
  "#7b9cbd",
  "#be9b80",
  "#e89d7c",
  "#7ba792",
  "#9a86b8",
  "#c98f9d",
  "#8fa3c9",
];
/** Finds or creates each named tag once per import batch. */
async function ensureTags(
  ctx: UserWrite,
  names: string[],
  verified: VerifiedRefs,
) {
  const existing = await ctx.db
    .query("tags")
    .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
    .take(201);
  if (existing.length > 200)
    throw new ConvexError("This workspace has too many tags.");
  const byName = new Map(
    existing.map((tag) => [tag.name.trim().toLowerCase(), tag._id]),
  );
  for (const name of names) {
    const key = name.trim().toLowerCase();
    if (byName.has(key)) continue;
    if (byName.size >= 200)
      throw new ConvexError(
        "Importing these tags would exceed 200 tags. Remove unused tags first.",
      );
    const id = await ctx.db.insert("tags", {
      userId: ctx.userId,
      name: text(name, 60),
      color: TAG_COLORS[byName.size % TAG_COLORS.length],
      order: byName.size,
    });
    byName.set(key, id);
  }
  for (const id of byName.values()) verified.verifiedIds.add(id);
  return (rowNames: string[]) =>
    rowNames.map((name) => byName.get(name.trim().toLowerCase())!);
}
export const importedRow = v.object({
  key: v.string(),
  accountId: v.id("accounts"),
  categoryId: v.id("categories"),
  categoryMatched: v.optional(v.boolean()),
  descriptionInferred: v.optional(v.boolean()),
  merchantName: v.string(),
  date: v.string(),
  amountCents: v.number(),
  originalName: v.string(),
  notes: v.string(),
  tags: v.optional(v.array(v.string())),
  reviewed: v.optional(v.boolean()),
});
export const importMapped = userMutation({
  args: { rows: v.array(importedRow) },
  returns: v.object({
    inserted: v.number(),
    skipped: v.number(),
    matched: v.number(),
  }),
  handler: async (ctx, { rows }) => await importMappedRows(ctx, rows),
});

type NonCsvSource = Exclude<Doc<"transactions">["source"], "csv">;
const NON_CSV_SOURCES: Record<NonCsvSource, true> = {
  manual: true,
  plaid: true,
  simplefin: true,
  lunchflow: true,
  sample: true,
};

// This batch only inserts CSV rows, so an empty probe stays valid across writes.
async function probeImportMatches(
  ctx: UserRead,
  rows: Infer<typeof importedRow>[],
) {
  const hasNonCsv = new Map<Id<"accounts">, boolean>();
  const ranges = new Map<Id<"accounts">, { minLo: string; maxHi: string }>();
  for (const { accountId, date, descriptionInferred } of rows) {
    if (descriptionInferred || hasNonCsv.has(accountId)) continue;
    let lo: string, hi: string;
    try {
      lo = shiftDate(date, -MATCH_WINDOW_DAYS);
      hi = shiftDate(date, MATCH_WINDOW_DAYS);
    } catch {
      // Retries check importKey before parsing a date. Preserve that order.
      hasNonCsv.set(accountId, true);
      ranges.delete(accountId);
      continue;
    }
    const range = ranges.get(accountId);
    if (!range) ranges.set(accountId, { minLo: lo, maxHi: hi });
    else {
      if (lo < range.minLo) range.minLo = lo;
      if (hi > range.maxHi) range.maxHi = hi;
    }
  }

  const sources = Object.keys(NON_CSV_SOURCES) as NonCsvSource[];
  for (const [accountId, { minLo, maxHi }] of ranges) {
    for (const source of sources) {
      const match = await ctx.db
        .query("transactions")
        .withIndex("by_userId_and_source_and_accountId_and_date", (q) =>
          q
            .eq("userId", ctx.userId)
            .eq("source", source)
            .eq("accountId", accountId)
            .gte("date", minLo)
            .lte("date", maxHi),
        )
        .first();
      if (match) {
        hasNonCsv.set(accountId, true);
        break;
      }
    }
    if (!hasNonCsv.has(accountId)) hasNonCsv.set(accountId, false);
  }
  return hasNonCsv;
}

/** Saves one batch of prepared spreadsheet rows; shared by the dialog and the background job. */
export async function importMappedRows(
  ctx: UserWrite,
  rows: Infer<typeof importedRow>[],
  importJobId?: Id<"importJobs">,
) {
  {
    if (rows.length > 100)
      throw new ConvexError("Import at most 100 rows per batch.");
    const merchantDeltas: MerchantCountDeltas = new Map();
    const verified = createVerifiedRefs();
    const ruleContext = await loadRuleContext(ctx);
    const merchantsByName = new Map<
      string,
      Pick<Doc<"merchants">, "_id" | "name">
    >();
    const tagNames = rows.flatMap((row) => row.tags ?? []);
    const tagIdsFor = tagNames.length
      ? await ensureTags(ctx, tagNames, verified)
      : () => [];
    const hasNonCsv = await probeImportMatches(ctx, rows);
    let inserted = 0,
      skipped = 0,
      matched = 0;
    for (const {
      key,
      merchantName,
      tags = [],
      reviewed = false,
      categoryMatched = false,
      descriptionInferred = false,
      ...fields
    } of rows) {
      if (!/^[a-f0-9]{64}$/.test(key))
        throw new ConvexError("Invalid import row key.");
      if (tags.length > 30)
        throw new ConvexError("Use at most 30 tags per row.");
      const importKey = `mapped-v1:${key}`;
      const existing = await ctx.db
        .query("transactions")
        .withIndex("by_userId_and_importKey", (q) =>
          q.eq("userId", ctx.userId).eq("importKey", importKey),
        )
        .unique();
      if (existing) {
        skipped++;
        continue;
      }
      if (!verified.verifiedIds.has(fields.accountId)) {
        await owned(ctx, fields.accountId);
        verified.verifiedIds.add(fields.accountId);
      }
      const tagIds = tagIdsFor(tags);
      // A bank sync or manual entry that already holds this purchase gains the
      // spreadsheet's notes, tags, category, and review state instead of a twin.
      const synced =
        descriptionInferred || hasNonCsv.get(fields.accountId) === false
          ? null
          : await findMatchingTransaction(
              ctx,
              {
                accountId: fields.accountId,
                date: fields.date,
                amountCents: fields.amountCents,
                originalName: fields.originalName,
              },
              (row) =>
                row.source !== "csv" && !row.importKey && !row.removedFromBank,
            );
      if (synced) {
        const editedFields = [...synced.editedFields];
        const patch: Partial<TransactionFields> = {
          tagIds: unionTags(synced.tagIds, tagIds),
          reviewed: synced.reviewed || reviewed,
        };
        if (!synced.notes && fields.notes) {
          patch.notes = fields.notes;
          if (!editedFields.includes("notes")) editedFields.push("notes");
        }
        if (categoryMatched && !editedFields.includes("categoryId")) {
          if (!verified.verifiedIds.has(fields.categoryId)) {
            await owned(ctx, fields.categoryId);
            verified.verifiedIds.add(fields.categoryId);
          }
          patch.categoryId = fields.categoryId;
          editedFields.push("categoryId");
        }
        const merged = { ...synced, ...patch };
        await ctx.db.patch(synced._id, {
          referenceCommit: ctx.db.vars.commitTs,
          ...patch,
          editedFields,
          importKey,
          updatedAt: Date.now(),
          searchText: await refreshSearch(ctx, merged, verified),
        });
        await ctx.db.insert("activity", {
          userId: ctx.userId,
          transactionId: synced._id,
          message: `Matched a spreadsheet row dated ${fields.date} and added its details instead of importing a duplicate.`,
        });
        matched++;
        continue;
      }
      // Merchant creation and transaction insertion share the same atomic batch.
      // A validation failure cannot leave behind partial rows or empty merchants.
      const name = descriptionInferred
        ? "No merchant supplied"
        : text(merchantName);
      const normalizedName = normalize(name);
      let merchant = merchantsByName.get(normalizedName);
      if (!merchant) {
        merchant = (await findMerchantByName(
          ctx,
          ctx.userId,
          normalizedName,
        )) ?? {
          _id: await ctx.db.insert("merchants", {
            userId: ctx.userId,
            name,
            normalizedName,
            color: "#648981",
            transactionCount: 0,
          }),
          name,
        };
        merchantsByName.set(normalizedName, merchant);
        rememberOwnedMerchant(verified, merchant);
      }
      await insertTransaction(
        ctx,
        {
          ...fields,
          merchantId: merchant._id,
          tagIds,
          reviewed,
          hidden: false,
          pending: false,
          splits: [],
        },
        "csv",
        importKey,
        ruleContext,
        // A category the file named is the person's choice; rules keep it.
        categoryMatched ? ["categoryId"] : [],
        merchantDeltas,
        verified,
        {
          ...(importJobId ? { importJobId } : {}),
          ...(descriptionInferred ? { importMatchDisabled: true } : {}),
        },
      );
      inserted++;
    }
    await flushMerchantCountDeltas(ctx, merchantDeltas);
    return { inserted, skipped, matched };
  }
}
export const attachStored = internalMutation({
  args: {
    userId: v.id("users"),
    transactionId: v.id("transactions"),
    storageId: v.id("_storage"),
    name: v.string(),
    contentType: v.string(),
    size: v.number(),
  },
  returns: v.id("attachments"),
  handler: async (ctx, args) => {
    const transaction = await owned(
      { ...ctx, userId: args.userId },
      args.transactionId,
    );
    const existing = await ctx.db
      .query("attachments")
      .withIndex("by_transactionId", (q) =>
        q.eq("transactionId", args.transactionId),
      )
      .take(20);
    if (existing.length >= 20)
      throw new ConvexError("A transaction can have up to 20 receipts.");
    await ctx.db.patch(transaction._id, {
      attachmentCount: existing.length + 1,
    });
    return await ctx.db.insert("attachments", {
      ...args,
      privateDownload: true,
    });
  },
});

function matchesReceiptType(bytes: ArrayBuffer, contentType: string) {
  const header = new Uint8Array(bytes);
  const matches = (signature: number[], offset = 0) =>
    signature.every((byte, index) => header[offset + index] === byte);
  switch (contentType) {
    case "image/jpeg":
      return matches([0xff, 0xd8, 0xff]);
    case "image/png":
      return matches([137, 80, 78, 71, 13, 10, 26, 10]);
    case "image/webp":
      return matches([82, 73, 70, 70]) && matches([87, 69, 66, 80], 8);
    case "application/pdf":
      return matches([37, 80, 68, 70, 45]);
    default:
      return false;
  }
}

export const uploadAttachment = userAction({
  args: {
    transactionId: v.id("transactions"),
    name: v.string(),
    contentType: v.string(),
    bytes: v.bytes(),
  },
  returns: v.id("attachments"),
  handler: async (ctx, args): Promise<Id<"attachments">> => {
    await ctx.runQuery(api.transactions.detail, { id: args.transactionId });
    text(args.name, 240);
    if (
      !matchesReceiptType(args.bytes, args.contentType) ||
      args.bytes.byteLength > 5 * 1024 * 1024 ||
      !args.bytes.byteLength
    )
      throw new ConvexError(
        "Choose a JPEG, PNG, WebP, or PDF receipt up to 5 MB.",
      );
    // Header checks reject mislabeled files; they are not a full file sanitizer.
    await ctx.runMutation(internal.providerSecurity.reserveMedia, {
      userId: ctx.userId,
      operation: "receiptUpload",
    });
    const storageId = await ctx.storage.store(
      new Blob([args.bytes], { type: args.contentType }),
    );
    try {
      return await ctx.runMutation(internal.transactions.attachStored, {
        userId: ctx.userId,
        transactionId: args.transactionId,
        storageId,
        name: args.name,
        contentType: args.contentType,
        size: args.bytes.byteLength,
      });
    } catch (error) {
      await ctx.storage.delete(storageId);
      throw error;
    }
  },
});
export const deleteAttachment = userMutation({
  args: { id: v.id("attachments") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const row = await owned(ctx, id);
    const transaction = await owned(ctx, row.transactionId);
    await ctx.storage.delete(row.storageId);
    await ctx.db.delete(id);
    await ctx.db.patch(transaction._id, {
      attachmentCount: Math.max(0, (transaction.attachmentCount ?? 1) - 1),
    });
    return null;
  },
});
