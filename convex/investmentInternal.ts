import { ConvexError, v } from "convex/values";
import { internalMutation, type MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { excludedAccountIds, redundantAliases } from "./lib/accountSync";
import {
  investmentEventKey,
  investmentLimits,
  normalizedInvestmentEvent,
  normalizedPosition,
  normalizedSecurity,
  sameDocumentFields,
  samePatchFields,
} from "./lib/investmentData";
import { date } from "./lib/access";

const leaseArgs = { itemId: v.id("plaidItems"), version: v.number() };
async function liveLease(
  ctx: MutationCtx,
  args: { itemId: Id<"plaidItems">; version: number },
) {
  const item = await ctx.db.get(args.itemId);
  if (
    !item ||
    item.status === "disconnected" ||
    item.syncVersion !== args.version ||
    (item.syncLease ?? 0) < Date.now()
  )
    throw new ConvexError("This investment sync was superseded.");
  const user = await ctx.db.get(item.userId);
  if (!user || user.isAnonymous)
    throw new ConvexError("The public demo cannot access real bank data.");
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", item.userId))
    .unique();
  if (
    !profile ||
    profile.demo ||
    profile.deletionRequestedAt ||
    profile.clearingAt
  )
    throw new ConvexError("Live investments require a personal workspace.");
  return item;
}

export const commit = internalMutation({
  args: {
    ...leaseArgs,
    securities: v.array(normalizedSecurity),
    holdings: v.array(normalizedPosition),
    events: v.array(normalizedInvestmentEvent),
    from: v.string(),
    to: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await liveLease(ctx, args);
    date(args.from);
    date(args.to);
    if (args.from > args.to)
      throw new ConvexError("The investment history range is invalid.");
    if (
      args.holdings.length > investmentLimits.holdings ||
      args.securities.length > investmentLimits.securities ||
      args.events.length > investmentLimits.events
    )
      throw new ConvexError(
        "This investment snapshot exceeds Marten's sync limit. Previous data has been kept.",
      );
    const accounts = await ctx.db
      .query("accounts")
      .withIndex("by_itemId", (q) => q.eq("itemId", item._id))
      .take(101);
    if (accounts.length > 100)
      throw new ConvexError("This connection has too many accounts.");
    const accountMap = new Map(
      accounts
        .filter(
          (row) => row.userId === item.userId && row.kind === "investment",
        )
        .map((row) => [row.plaidAccountId, row._id]),
    );
    const skipped = new Set([
      ...excludedAccountIds(item),
      ...redundantAliases(accounts),
    ]);
    /** Null for an account the owner stopped or merged away. */
    const accountFor = (providerId: string) => {
      if (skipped.has(providerId)) return null;
      const id = accountMap.get(providerId);
      if (!id)
        throw new ConvexError(
          "An investment account could not be verified. Previous data has been kept.",
        );
      return id;
    };
    const existingSecurities = await ctx.db
      .query("investmentSecurities")
      .withIndex("by_itemId", (q) => q.eq("itemId", item._id))
      .take(investmentLimits.securities + 1);
    // Only accounts still syncing here take part in reconciliation; history
    // kept on a stopped or merged account is never removed by its siblings.
    const activeAccountIds = new Set<string>(accounts.map((row) => row._id));
    const savedHoldings = await ctx.db
      .query("investmentHoldings")
      .withIndex("by_itemId", (q) => q.eq("itemId", item._id))
      .take(investmentLimits.holdings + 1);
    const savedEvents = await ctx.db
      .query("investmentTransactions")
      .withIndex("by_itemId", (q) => q.eq("itemId", item._id))
      .take(investmentLimits.events + 1);
    if (
      existingSecurities.length > investmentLimits.securities ||
      savedHoldings.length > investmentLimits.holdings ||
      savedEvents.length > investmentLimits.events
    )
      throw new ConvexError(
        "Investment history has reached Marten's storage limit. Previous data has been kept.",
      );
    for (const row of [
      ...existingSecurities,
      ...savedHoldings,
      ...savedEvents,
    ])
      if (row.userId !== item.userId)
        throw new ConvexError("Investment ownership could not be verified.");
    const previousHoldings = savedHoldings.filter((row) =>
      activeAccountIds.has(row.accountId),
    );
    const previousEvents = savedEvents.filter((row) =>
      activeAccountIds.has(row.accountId),
    );

    const existingSecurityDocs = new Map(
      existingSecurities.map((row) => [row.providerSecurityId, row]),
    );
    const securities = new Map(
      existingSecurities.map((row) => [row.providerSecurityId, row._id]),
    );
    const distinctSecurities = new Map(
      args.securities.map((row) => [row.providerSecurityId, row]),
    );
    const mergedSecurityCount = new Set([
      ...securities.keys(),
      ...distinctSecurities.keys(),
    ]).size;
    if (mergedSecurityCount > investmentLimits.securities)
      throw new ConvexError(
        "Investment securities have reached Marten's storage limit. Previous data has been kept.",
      );
    for (const row of distinctSecurities.values()) {
      const existing = existingSecurityDocs.get(row.providerSecurityId);
      if (existing) {
        if (!samePatchFields(existing, row))
          await ctx.db.patch(existing._id, row);
      } else
        securities.set(
          row.providerSecurityId,
          await ctx.db.insert("investmentSecurities", {
            ...row,
            userId: item.userId,
            itemId: item._id,
          }),
        );
    }
    const securityFor = (providerId: string) => {
      const id = securities.get(providerId);
      if (!id)
        throw new ConvexError(
          "A holding's security details are incomplete. Previous data has been kept.",
        );
      return id;
    };
    const holdingKey = (
      accountId: Id<"accounts">,
      securityId: Id<"investmentSecurities">,
    ) => JSON.stringify([accountId, securityId]);
    const oldHoldings = new Map(
      previousHoldings.map((row) => [
        holdingKey(row.accountId, row.securityId),
        row,
      ]),
    );
    const retained = new Set<string>();
    const refreshed = new Set<Id<"accounts">>();
    const now = Date.now();
    for (const {
      providerAccountId,
      providerSecurityId,
      ...position
    } of args.holdings) {
      const accountId = accountFor(providerAccountId);
      if (!accountId) continue;
      const securityId = securityFor(providerSecurityId);
      const key = holdingKey(accountId, securityId);
      if (retained.has(key))
        throw new ConvexError(
          "The bank returned duplicate investment positions. Previous data has been kept.",
        );
      retained.add(key);
      refreshed.add(accountId);
      const row = {
        ...position,
        userId: item.userId,
        itemId: item._id,
        accountId,
        securityId,
        syncedAt: now,
      };
      const previous = oldHoldings.get(key);
      if (previous) await ctx.db.replace(previous._id, row);
      else await ctx.db.insert("investmentHoldings", row);
    }
    for (const [key, row] of oldHoldings)
      if (!retained.has(key)) await ctx.db.delete(row._id);
    // Positions kept from an earlier connection or a merge were a stand-in
    // until this account's own snapshot arrived.
    for (const accountId of refreshed)
      for (const row of await ctx.db
        .query("investmentHoldings")
        .withIndex("by_userId_and_accountId", (q) =>
          q.eq("userId", item.userId).eq("accountId", accountId),
        )
        .filter((q) => q.neq(q.field("itemId"), item._id))
        .take(investmentLimits.holdings + 1))
        await ctx.db.delete(row._id);

    const incoming = new Map(
      args.events
        .filter((row) => accountFor(row.providerAccountId))
        .map((row) => [row.providerTransactionId, row]),
    );
    const oldEvents = new Map(
      previousEvents.map((row) => [row.providerTransactionId, row]),
    );
    if (
      new Set([...oldEvents.keys(), ...incoming.keys()]).size >
      investmentLimits.events
    )
      throw new ConvexError(
        "Investment activity has reached Marten's 5,000-event storage limit. Previous data has been kept.",
      );
    // Activity kept while an account was stopped, or merged into it, comes back
    // from the bank. Take those rows over instead of saving a second copy.
    const reclaimed = new Map<string, Doc<"investmentTransactions">>();
    const unsaved = [...incoming.values()].filter(
      (row) => !oldEvents.has(row.providerTransactionId),
    );
    for (const accountId of new Set(
      unsaved.map((row) => accountFor(row.providerAccountId)!),
    )) {
      const kept = await ctx.db
        .query("investmentTransactions")
        .withIndex("by_userId_and_accountId_and_date", (q) =>
          q
            .eq("userId", item.userId)
            .eq("accountId", accountId)
            .gte("date", args.from)
            .lte("date", args.to),
        )
        .filter((q) =>
          q.and(
            q.neq(q.field("itemId"), item._id),
            q.eq(q.field("removed"), false),
          ),
        )
        .take(investmentLimits.events);
      if (!kept.length) continue;
      const events = unsaved.filter(
        (row) => accountFor(row.providerAccountId) === accountId,
      );
      const free = new Set(kept);
      const byProviderId = new Map<string, Doc<"investmentTransactions">[]>();
      const byEventKey = new Map<string, Doc<"investmentTransactions">[]>();
      for (const row of kept) {
        const providerBucket = byProviderId.get(row.providerTransactionId);
        if (providerBucket) providerBucket.push(row);
        else byProviderId.set(row.providerTransactionId, [row]);
        const key = investmentEventKey(row);
        const keyBucket = byEventKey.get(key);
        if (keyBucket) keyBucket.push(row);
        else byEventKey.set(key, [row]);
      }
      for (const bucket of byProviderId.values()) bucket.reverse();
      for (const bucket of byEventKey.values()) bucket.reverse();
      const claim = (
        buckets: Map<string, Doc<"investmentTransactions">[]>,
        keyOf: (event: (typeof events)[number]) => string,
      ) => {
        for (const event of events) {
          if (reclaimed.has(event.providerTransactionId)) continue;
          const bucket = buckets.get(keyOf(event));
          if (!bucket) continue;
          while (bucket.length) {
            const row = bucket.pop()!;
            if (!free.has(row)) continue;
            reclaimed.set(event.providerTransactionId, row);
            free.delete(row);
            break;
          }
        }
      };
      claim(byProviderId, (event) => event.providerTransactionId);
      claim(byEventKey, (event) => investmentEventKey(event));
    }
    // Cancellation references can cross a page or extend outside this fetched window.
    const canceled = new Set<string>();
    for (const row of [
      ...previousEvents.filter(
        (row) => !row.removed && (row.date < args.from || row.date > args.to),
      ),
      ...incoming.values(),
    ])
      if (row.cancelTransactionId) canceled.add(row.cancelTransactionId);
    for (const {
      providerAccountId,
      providerSecurityId,
      ...event
    } of incoming.values()) {
      if (event.date < args.from || event.date > args.to)
        throw new ConvexError(
          "The bank returned activity outside the requested range.",
        );
      const row = {
        ...event,
        userId: item.userId,
        itemId: item._id,
        accountId: accountFor(providerAccountId)!,
        securityId:
          providerSecurityId === null ? null : securityFor(providerSecurityId),
        canceled: canceled.has(event.providerTransactionId),
        removed: false,
      };
      const previous =
        oldEvents.get(event.providerTransactionId) ??
        reclaimed.get(event.providerTransactionId);
      if (previous) {
        if (!sameDocumentFields(previous, row))
          await ctx.db.replace(previous._id, row);
      } else await ctx.db.insert("investmentTransactions", row);
    }
    for (const row of previousEvents) {
      if (incoming.has(row.providerTransactionId)) continue;
      const nextCanceled = canceled.has(row.providerTransactionId);
      const nextRemoved =
        row.removed || (row.date >= args.from && row.date <= args.to);
      if (nextCanceled !== row.canceled || nextRemoved !== row.removed)
        await ctx.db.patch(row._id, {
          canceled: nextCanceled,
          removed: nextRemoved,
        });
    }
    const state = await ctx.db
      .query("investmentSyncStates")
      .withIndex("by_itemId", (q) => q.eq("itemId", item._id))
      .unique();
    const stateFields = {
      userId: item.userId,
      itemId: item._id,
      syncedAt: now,
      historyFrom:
        state?.historyFrom && state.historyFrom < args.from
          ? state.historyFrom
          : args.from,
      historyTo: args.to,
      error: null,
    };
    if (state) await ctx.db.replace(state._id, stateFields);
    else await ctx.db.insert("investmentSyncStates", stateFields);
    return null;
  },
});

export const fail = internalMutation({
  args: { ...leaseArgs, error: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (
      !item ||
      item.status === "disconnected" ||
      item.syncVersion !== args.version
    )
      return null;
    const user = await ctx.db.get(item.userId);
    if (!user || user.isAnonymous) return null;
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", item.userId))
      .unique();
    if (
      !profile ||
      profile.demo ||
      profile.deletionRequestedAt ||
      profile.clearingAt
    )
      return null;
    const state = await ctx.db
      .query("investmentSyncStates")
      .withIndex("by_itemId", (q) => q.eq("itemId", item._id))
      .unique();
    if (state) await ctx.db.patch(state._id, { error: args.error });
    else
      await ctx.db.insert("investmentSyncStates", {
        userId: item.userId,
        itemId: item._id,
        syncedAt: null,
        historyFrom: null,
        historyTo: null,
        error: args.error,
      });
    return null;
  },
});
