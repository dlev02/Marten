import { reconcilePlaidAccount } from "./lib/importedAccounts";
import {
  excludedAccountIds,
  redundantAliases,
  rotatedPlaidIds,
} from "./lib/accountSync";
import {
  connectionAttention,
  type ConnectionAttention,
} from "./lib/bankProviders";
import { ConvexError, v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { sealCredential } from "./lib/credentialCrypto";
import { env } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import {
  bankAccount,
  bankTransaction,
  environment,
  errorAttention,
  isAccessEndedError,
  pendingReconnectMessage,
  safeError,
  defaultBankCategory,
  plaidAllowedFor,
  plaidRestrictedMessage,
} from "./lib/plaidApi";
import {
  applyRules,
  loadRuleContext,
  type RuleContext,
  canAdoptBankRow,
  changeMerchantCount,
  flushMerchantCountDeltas,
  type MerchantCountDeltas,
  findBankDuplicateTransaction,
  createVerifiedRefs,
  rememberOwnedMerchant,
  refreshSearch,
  type TransactionFields,
  findMatchingTransaction,
  loadNearbyTransactions,
  unionTags,
} from "./lib/transactions";
import { normalize } from "./lib/finance";
import { findMerchantByName } from "./lib/merchantAliases";
const itemArgs = { itemId: v.id("plaidItems"), version: v.number() };
const LEASE_MS = 120000;
async function liveProfile(ctx: Pick<QueryCtx, "db">, userId: Id<"users">) {
  const user = await ctx.db.get(userId);
  if (!user || user.isAnonymous)
    throw new ConvexError(
      "Create an account before connecting a bank. The public demo cannot access real bank data.",
    );
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
  if (
    !profile ||
    profile.demo ||
    profile.deletionRequestedAt ||
    profile.clearingAt
  )
    throw new ConvexError(
      "Create a personal workspace before connecting a bank. Sample data cannot be mixed with live accounts.",
    );
  return profile;
}
async function fenced(
  ctx: MutationCtx,
  args: { itemId: Id<"plaidItems">; version: number },
) {
  const item = await ctx.db.get(args.itemId);
  if (
    !item ||
    item.status === "disconnected" ||
    item.syncVersion !== args.version ||
    !item.syncLease ||
    item.syncLease < Date.now()
  )
    throw new ConvexError("This sync was superseded. Try again.");
  await liveProfile(ctx, item.userId);
  await ctx.db.patch(item._id, { syncLease: Date.now() + LEASE_MS });
  return item;
}
export const context = internalQuery({
  args: {
    userId: v.id("users"),
    itemId: v.optional(v.id("plaidItems")),
    // Linking (new tokens and exchanges) honors PLAID_ALLOWED_EMAILS; syncing an
    // existing connection does not, so a later allowlist change cannot strand data.
    link: v.optional(v.boolean()),
  },
  returns: v.union(schema.doc("plaidItems"), v.null()),
  handler: async (ctx, args) => {
    await liveProfile(ctx, args.userId);
    if (args.link) {
      const user = await ctx.db.get(args.userId);
      if (!plaidAllowedFor(user?.email, user?.emailVerificationTime))
        throw new ConvexError(plaidRestrictedMessage);
    }
    if (!args.itemId) return null;
    const item = await ctx.db.get(args.itemId);
    if (!item || item.userId !== args.userId)
      throw new ConvexError("This bank connection is unavailable.");
    return item;
  },
});
export const saveItem = internalMutation({
  args: {
    userId: v.id("users"),
    plaidItemId: v.string(),
    accessToken: v.string(),
    institutionId: v.string(),
    institution: v.string(),
    logoUrl: v.optional(v.string()),
    products: v.array(v.string()),
    environment,
    importFromDate: v.optional(v.string()),
  },
  returns: v.object({
    itemId: v.id("plaidItems"),
    duplicate: v.boolean(),
    sameItem: v.boolean(),
  }),
  handler: async (ctx, args) => {
    await liveProfile(ctx, args.userId);
    const exact = await ctx.db
      .query("plaidItems")
      .withIndex("by_plaidItemId", (q) => q.eq("plaidItemId", args.plaidItemId))
      .unique();
    if (exact) {
      if (exact.userId !== args.userId)
        throw new ConvexError("This bank connection is already in use.");
      // /item/remove would revoke this existing Item too. Keep the fresh token,
      // restore connected status if previously errored/disconnected, and re-sync.
      await ctx.db.patch(exact._id, {
        accessToken: await sealCredential(
          args.accessToken,
          env.CREDENTIALS_KEY,
        ),
        products: args.products,
        ...repairedItem(exact),
      });
      await ctx.scheduler.runAfter(0, internal.plaid.syncItem, {
        itemId: exact._id,
      });
      return { itemId: exact._id, duplicate: false, sameItem: true };
    }
    const same = await ctx.db
      .query("plaidItems")
      .withIndex("by_userId_and_institutionId", (q) =>
        q.eq("userId", args.userId).eq("institutionId", args.institutionId),
      )
      .take(100);
    const existing = same.find(
      (item) =>
        item.status !== "disconnected" && item.environment === args.environment,
    );
    if (existing) {
      await ctx.db.patch(existing._id, {
        status: "error",
        error:
          "Another connection was attempted at this bank. Reconnect this existing connection to restore access.",
        attention: "reconnect",
        syncVersion: (existing.syncVersion ?? 0) + 1,
        syncLease: undefined,
      });
      return { itemId: existing._id, duplicate: true, sameItem: false };
    }
    const itemId = await ctx.db.insert("plaidItems", {
      ...args,
      accessToken: await sealCredential(args.accessToken, env.CREDENTIALS_KEY),
      status: "connected",
      syncVersion: 0,
    });
    await ctx.scheduler.runAfter(0, internal.plaid.syncItem, { itemId });
    return { itemId, duplicate: false, sameItem: false };
  },
});
// A working token doesn't establish that the owner renewed access. Keep the
// advance notice actionable alongside any problem with this particular sync.
function syncIssue(
  pendingReconnect: boolean | undefined,
  error?: string,
  attention?: ConnectionAttention,
) {
  if (!pendingReconnect) return { error, attention };
  return {
    error: error
      ? `${pendingReconnectMessage} ${error}`
      : pendingReconnectMessage,
    attention: "reconnect" as const,
  };
}

function syncFailure(
  item: Doc<"plaidItems">,
  error: string,
  attention: ConnectionAttention,
  accessEnded = false,
) {
  const pendingReconnect = accessEnded ? undefined : item.pendingReconnect;
  return { pendingReconnect, ...syncIssue(pendingReconnect, error, attention) };
}

/** Fence any in-flight sync so it can't restore a notice after repair. */
function repairedItem(item: Doc<"plaidItems">) {
  return {
    syncVersion: (item.syncVersion ?? 0) + 1,
    syncLease: undefined,
    pendingReconnect: undefined,
    status: "connected" as const,
    error: undefined,
    attention: undefined,
  };
}

export const prepareReconnectSync = internalMutation({
  args: { itemId: v.id("plaidItems"), userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (!item || item.userId !== args.userId || item.status === "disconnected")
      return null;
    await ctx.db.patch("plaidItems", item._id, repairedItem(item));
    return null;
  },
});
export const acquire = internalMutation({
  args: { itemId: v.id("plaidItems") },
  returns: v.union(schema.doc("plaidItems"), v.null()),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (
      !item ||
      item.status === "disconnected" ||
      (item.syncLease ?? 0) > Date.now()
    )
      return null;
    await liveProfile(ctx, item.userId);
    const syncVersion = (item.syncVersion ?? 0) + 1;
    const syncLease = Date.now() + LEASE_MS;
    const update = {
      syncVersion,
      syncLease,
      status: "syncing" as const,
      ...syncIssue(item.pendingReconnect, undefined, item.attention),
    };
    await ctx.db.patch(item._id, update);
    return { ...item, ...update };
  },
});
export const heartbeat = internalMutation({
  args: itemArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    await fenced(ctx, args);
    return null;
  },
});

async function accountSyncScope(
  ctx: MutationCtx,
  item: Doc<"plaidItems">,
  accounts: readonly { accountId: string }[],
) {
  const rawItemAccounts = await ctx.db
    .query("accounts")
    .withIndex("by_itemId", (q) => q.eq("itemId", item._id))
    .take(201);
  const itemAccounts = rawItemAccounts.filter((a) => a.userId === item.userId);
  // A former ID may still be an exact match on a disconnected Item.
  // Only current, unmerged matches make workspace reconciliation unnecessary.
  if (
    rawItemAccounts.length <= 200 &&
    accounts.every(({ accountId }) =>
      itemAccounts.some((a) => a.plaidAccountId === accountId && !a.mergeState),
    )
  )
    return [itemAccounts, [], []] as const;

  return Promise.all([
    ctx.db
      .query("accounts")
      .withIndex("by_userId", (q) => q.eq("userId", item.userId))
      .take(201),
    ctx.db
      .query("plaidItems")
      .withIndex("by_userId", (q) => q.eq("userId", item.userId))
      .take(101),
    ctx.db
      .query("simplefinConnections")
      .withIndex("by_userId", (q) => q.eq("userId", item.userId))
      .take(10),
  ]);
}

export const updateAccounts = internalMutation({
  args: {
    ...itemArgs,
    accounts: v.array(bankAccount),
    logoUrl: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await fenced(ctx, args);
    if (args.accounts.length > 100)
      throw new ConvexError("This connection has too many accounts.");
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const excluded = excludedAccountIds(item);
    const accounts = args.accounts.filter((a) => !excluded.has(a.accountId));
    const [ownedAccounts, userItems, userBridges] = await accountSyncScope(
      ctx,
      item,
      accounts,
    );
    if (ownedAccounts.length > 200)
      throw new ConvexError("This workspace has too many accounts.");
    const disconnectedItems = userItems.filter(
      (row) => row.status === "disconnected",
    );
    const disconnectedItemIds = new Set<string>(
      disconnectedItems.map((row) => row._id),
    );
    const disconnectedItemInstitutionIds = new Map<string, string>(
      disconnectedItems.map((row) => [row._id, row.institutionId]),
    );
    const disconnectedBridgeIds = new Set<string>(
      userBridges
        .filter((row) => row.status === "disconnected")
        .map((row) => row._id),
    );
    const incomingIds = new Set(accounts.map((a) => a.accountId));
    const incomingForMatch = accounts.map((a) => ({
      ...a,
      institution: item.institution,
    }));
    const claimedAccountIds = new Set<string>();
    // Reserve every account still known by its current ID first, so the order
    // Plaid lists accounts in can never let an old copy take a live one's row.
    const exactMatches = new Map<string, Doc<"accounts">>();
    for (const { accountId: plaidAccountId } of accounts) {
      const candidates = ownedAccounts.filter(
        (a) =>
          a.plaidAccountId === plaidAccountId &&
          !a.mergeState &&
          // Never silently steal an account actively bound to a different Item.
          (!a.itemId ||
            a.itemId === item._id ||
            disconnectedItemIds.has(a.itemId)),
      );
      const exact =
        candidates.find((a) => a.itemId === item._id) ?? candidates[0];
      if (!exact) continue;
      exactMatches.set(plaidAccountId, exact);
      claimedAccountIds.add(exact._id);
    }
    const isCurrent = (a: Doc<"accounts">) =>
      claimedAccountIds.has(a._id) ||
      (!!a.plaidAccountId && incomingIds.has(a.plaidAccountId));
    for (const incoming of accounts) {
      const { accountId: plaidAccountId, ...data } = incoming;
      const synced = {
        balanceCents: data.balanceCents,
        currency: data.currency,
        availableCents: data.availableCents,
        limitCents: data.limitCents,
        statementCents: data.statementCents,
        minimumCents: data.minimumCents,
        dueDate: data.dueDate,
        statementDate: data.statementDate,
        itemId: item._id,
        plaidAccountId,
        manual: false,
        updatedAt: now,
        lastSyncedAt: now,
        presentInLastSync: true,
        syncDetached: undefined,
        detachedItemId: undefined,
        detachedProvider: undefined,
        ...(args.logoUrl ? { logoUrl: args.logoUrl } : {}),
      };
      let accountId: Id<"accounts">;
      const exact = exactMatches.get(plaidAccountId);
      const formerOwners = exact
        ? []
        : ownedAccounts.filter(
            (a) =>
              a.itemId === item._id &&
              !a.mergeState &&
              a.previousPlaidAccountIds?.includes(plaidAccountId),
          );
      // The bank still lists an old copy beside the account that replaced it.
      if (formerOwners.some(isCurrent)) continue;
      if (exact) {
        accountId = exact._id;
        // Name and visibility are user preferences. Cached bank data never replaces them.
        await ctx.db.patch(accountId, {
          ...synced,
          ...(exact.itemId && exact.itemId !== item._id
            ? { reconciledAt: now }
            : {}),
        });
      } else {
        const reconciled =
          formerOwners.length === 1
            ? { account: formerOwners[0], reason: "rotated" as const }
            : reconcilePlaidAccount({
                ownedAccounts,
                incoming: { ...incoming, institution: item.institution },
                incomingAccounts: incomingForMatch,
                itemId: item._id,
                institutionId: item.institutionId,
                institution: item.institution,
                disconnectedItemIds,
                disconnectedItemInstitutionIds,
                disconnectedBridgeIds,
                claimedAccountIds,
              });
        if (reconciled) {
          const target = reconciled.account;
          accountId = target._id;
          claimedAccountIds.add(accountId);
          const previousPlaidAccountIds = rotatedPlaidIds(
            target,
            plaidAccountId,
          );
          await ctx.db.patch(accountId, {
            ...synced,
            previousPlaidAccountIds,
            ...(reconciled.reason !== "imported" ? { reconciledAt: now } : {}),
            institution: item.institution,
            subtype: data.subtype,
            // Clear stale disconnected bridge link only when adopting onto Plaid.
            ...(target.simplefinConnectionId &&
            disconnectedBridgeIds.has(target.simplefinConnectionId)
              ? {
                  simplefinConnectionId: undefined,
                  simplefinAccountId: undefined,
                  bankProvider: undefined,
                }
              : {}),
          });
          // Keep in-memory list accurate for remaining accounts in this batch.
          target.manual = false;
          target.itemId = item._id;
          target.plaidAccountId = plaidAccountId;
          target.previousPlaidAccountIds = previousPlaidAccountIds;
        } else {
          if (ownedAccounts.length >= 200)
            throw new ConvexError("This connection would exceed 200 accounts.");
          accountId = await ctx.db.insert("accounts", {
            ...synced,
            name: data.name,
            mask: data.mask,
            kind: data.kind,
            subtype: data.subtype,
            userId: item.userId,
            institution: item.institution,
            hidden: false,
            excludeNetWorth: false,
            closed: false,
          });
          claimedAccountIds.add(accountId);
          ownedAccounts.push((await ctx.db.get(accountId))!);
        }
      }
      const snapshot = await ctx.db
        .query("balances")
        .withIndex("by_accountId_and_date", (q) =>
          q.eq("accountId", accountId).eq("date", today),
        )
        .unique();
      if (snapshot) {
        if (snapshot.balanceCents !== data.balanceCents)
          await ctx.db.patch(snapshot._id, {
            balanceCents: data.balanceCents,
          });
      } else
        await ctx.db.insert("balances", {
          userId: item.userId,
          accountId,
          date: today,
          balanceCents: data.balanceCents,
        });
    }
    for (const account of ownedAccounts)
      if (
        account.itemId === item._id &&
        !account.manual &&
        !account.closed &&
        !account.mergeState &&
        !claimedAccountIds.has(account._id) &&
        account.presentInLastSync !== false
      )
        await ctx.db.patch(account._id, { presentInLastSync: false });
    return null;
  },
});
type CategoryCache = {
  categories?: Omit<Doc<"categories">, "_creationTime">[];
  groups?: Omit<Doc<"groups">, "_creationTime">[];
};

async function defaultCategory(
  ctx: MutationCtx,
  cache: CategoryCache,
  userId: Id<"users">,
  primary: string,
  amount: number,
) {
  const categories = (cache.categories ??= await ctx.db
    .query("categories")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(500));
  const { name, kind } = defaultBankCategory(primary, amount);
  const found = categories.find((c) => c.name === name);
  if (found) return found._id;
  const groups = (cache.groups ??= await ctx.db
    .query("groups")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(100));
  let groupId = groups.find((g) => g.kind === kind)?._id;
  if (!groupId) {
    const group = {
      userId,
      name:
        kind === "expense"
          ? "Expenses"
          : kind === "income"
            ? "Income"
            : "Transfers",
      kind,
      order: groups.length,
    };
    groupId = await ctx.db.insert("groups", group);
    groups.push({ ...group, _id: groupId });
  }
  const category = {
    userId,
    groupId,
    name,
    emoji: kind === "transfer" ? "↔" : "•",
    order: categories.length,
    enabled: true,
  };
  const categoryId = await ctx.db.insert("categories", category);
  categories.push({ ...category, _id: categoryId });
  return categoryId;
}
export const ingestTransactions = internalMutation({
  args: {
    ...itemArgs,
    transactions: v.array(bankTransaction),
    // Bank IDs elsewhere in this sync that this batch must not adopt.
    twinIds: v.optional(v.array(v.string())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await fenced(ctx, args);
    if (args.transactions.length > 100)
      throw new ConvexError(
        "Sync batches must contain at most 100 transactions.",
      );
    const profile = await liveProfile(ctx, item.userId);
    const userCtx = { ...ctx, userId: item.userId };
    const excluded = excludedAccountIds(item);
    const merchantDeltas: MerchantCountDeltas = new Map();
    const verified = createVerifiedRefs();
    const merchantsByName = new Map<string, Doc<"merchants">>();
    // Several historical names can resolve to the same merchant.
    const addedLogos = new Set<Id<"merchants">>();
    const categoryCache: CategoryCache = {};
    let ruleContext: RuleContext | undefined;
    const accounts = new Map<string, Doc<"accounts"> | null>();
    const twins = new Set(args.twinIds);
    let aliases: Set<string> | undefined;
    for (const incoming of args.transactions) {
      if (excluded.has(incoming.accountId)) continue;
      let account = accounts.get(incoming.accountId);
      if (account === undefined) {
        account = await ctx.db
          .query("accounts")
          .withIndex("by_userId_and_plaidAccountId", (q) =>
            q
              .eq("userId", item.userId)
              .eq("plaidAccountId", incoming.accountId),
          )
          .unique();
        accounts.set(incoming.accountId, account);
      }
      if (!account || account.itemId !== item._id) {
        aliases ??= redundantAliases(
          await ctx.db
            .query("accounts")
            .withIndex("by_itemId", (q) => q.eq("itemId", item._id))
            .take(201),
        );
        // The live copy of this account carries the same purchase.
        if (aliases.has(incoming.accountId)) continue;
        throw new ConvexError(
          "A transaction account is unavailable. Reconnect to update the shared accounts.",
        );
      }
      verified.verifiedIds.add(account._id);
      // Investment activity is opt-in; see profiles.investmentActivity.
      if (account.kind === "investment" && !profile?.investmentActivity)
        continue;
      const postedRow = await ctx.db
        .query("transactions")
        .withIndex("by_userId_and_plaidTransactionId", (q) =>
          q
            .eq("userId", item.userId)
            .eq("plaidTransactionId", incoming.transactionId),
        )
        .unique();
      const pendingRow = incoming.pendingTransactionId
        ? await ctx.db
            .query("transactions")
            .withIndex("by_userId_and_plaidTransactionId", (q) =>
              q
                .eq("userId", item.userId)
                .eq("plaidTransactionId", incoming.pendingTransactionId),
            )
            .unique()
        : null;
      const posted =
        postedRow && postedRow.accountId === account._id ? postedRow : null;
      const pending =
        pendingRow && pendingRow.accountId === account._id ? pendingRow : null;
      const existing = posted ?? pending;
      if (existing) {
        // If both posted and pending rows somehow exist separately on this account,
        // fold any user annotations from the pending twin and retire it.
        const strayPending =
          posted && pending && posted._id !== pending._id && !pending.removedFromBank
            ? pending
            : null;
        // Carry the pending row (and therefore attachments/activity) into its posted identity.
        const fields: TransactionFields = {
          accountId: existing.accountId,
          merchantId:
            !existing.editedFields.includes("merchantId") &&
            strayPending?.editedFields.includes("merchantId")
              ? strayPending.merchantId
              : existing.merchantId,
          categoryId:
            !existing.editedFields.includes("categoryId") &&
            strayPending?.editedFields.includes("categoryId")
              ? strayPending.categoryId
              : existing.categoryId,
          date: existing.editedFields.includes("date")
            ? existing.date
            : incoming.date,
          amountCents: existing.editedFields.includes("amountCents")
            ? existing.amountCents
            : incoming.amountCents,
          originalName: incoming.name,
          notes: existing.notes || strayPending?.notes || "",
          tagIds: strayPending
            ? unionTags(existing.tagIds, strayPending.tagIds)
            : existing.tagIds,
          reviewed: existing.reviewed || !!strayPending?.reviewed,
          hidden: existing.hidden || !!strayPending?.hidden,
          pending: incoming.pending,
          splits: existing.splits,
        };
        // A changed authorization amount needs a review when a user has already split it.
        let splitDraft = existing.splitDraft;
        if (
          fields.splits.length &&
          fields.splits.reduce((sum, s) => sum + s.amountCents, 0) !==
            fields.amountCents
        ) {
          splitDraft = fields.splits;
          fields.splits = [];
          fields.reviewed = false;
          await ctx.db.insert("activity", {
            userId: item.userId,
            transactionId: existing._id,
            message: `The bank changed the amount from ${(existing.amountCents / 100).toFixed(2)} to ${(fields.amountCents / 100).toFixed(2)} USD. Your original split allocations are saved for review. Reports use the posted total until the split is reconciled.`,
          });
        }
        await ctx.db.patch(existing._id, {
          ...fields,
          referenceCommit: ctx.db.vars.commitTs,
          splitDraft,
          plaidTransactionId: incoming.transactionId,
          pendingTransactionId: incoming.pendingTransactionId,
          removedFromBank: false,
          updatedAt: Date.now(),
          searchText: await refreshSearch(userCtx, fields, verified),
        });
        if (existing.removedFromBank)
          await changeMerchantCount(
            ctx,
            null,
            fields.merchantId,
            merchantDeltas,
          );
        else if (fields.merchantId !== existing.merchantId)
          await changeMerchantCount(
            ctx,
            existing.merchantId,
            fields.merchantId,
            merchantDeltas,
          );
        if (strayPending) {
          await ctx.db.patch(strayPending._id, {
            removedFromBank: true,
            updatedAt: Date.now(),
          });
          await changeMerchantCount(
            ctx,
            strayPending.merchantId,
            null,
            merchantDeltas,
          );
        }
        continue;
      }
      // Apply the saved cutover on every sync. Existing provider records above
      // still receive corrections, and the cursor always consumes every page.
      if (item.importFromDate && incoming.date < item.importFromDate) continue;
      const nearby = await loadNearbyTransactions(
        userCtx,
        account._id,
        incoming.date,
      );
      // A row imported from a spreadsheet (such as a Monarch export) before
      // this bank connected becomes the bank's row, keeping its annotations.
      const imported = await findMatchingTransaction(
        userCtx,
        {
          accountId: account._id,
          date: incoming.date,
          amountCents: incoming.amountCents,
          originalName: incoming.name,
        },
        (row) =>
          row.source === "csv" &&
          !row.plaidTransactionId &&
          !row.simplefinTransactionId &&
          !row.removedFromBank,
        nearby,
      );
      if (imported) {
        const fields: TransactionFields = {
          accountId: imported.accountId,
          merchantId: imported.merchantId,
          categoryId: imported.categoryId,
          date: imported.editedFields.includes("date")
            ? imported.date
            : incoming.date,
          amountCents: imported.amountCents,
          originalName: incoming.name,
          notes: imported.notes,
          tagIds: imported.tagIds,
          reviewed: imported.reviewed,
          hidden: imported.hidden,
          pending: incoming.pending,
          splits: imported.splits,
        };
        await ctx.db.patch(imported._id, {
          ...fields,
          source: "plaid",
          plaidTransactionId: incoming.transactionId,
          pendingTransactionId: incoming.pendingTransactionId,
          removedFromBank: false,
          updatedAt: Date.now(),
          searchText: await refreshSearch(userCtx, fields, verified),
        });
        continue;
      }
      // When an account was re-adopted (rotated Plaid ID or reconnected Item),
      // adopt matching prior posted rows in place instead of duplicating history.
      // History merged in from a retired copy is adopted the same way.
      const reconnectedMatch =
        !incoming.pending
          ? await findBankDuplicateTransaction(
              userCtx,
              {
                accountId: account._id,
                date: incoming.date,
                amountCents: incoming.amountCents,
                originalName: incoming.name,
                merchantName: incoming.merchant,
              },
              (row) =>
                !(row.plaidTransactionId && twins.has(row.plaidTransactionId)) &&
                canAdoptBankRow(
                  row,
                  { date: incoming.date, source: "plaid" },
                  account.reconciledAt,
                ),
              nearby,
            )
          : null;
      const writeTimestamp = account.reconciledAt
        ? Math.max(Date.now(), account.reconciledAt + 1)
        : Date.now();
      if (reconnectedMatch) {
        const fields: TransactionFields = {
          accountId: reconnectedMatch.accountId,
          merchantId: reconnectedMatch.merchantId,
          categoryId: reconnectedMatch.categoryId,
          date: reconnectedMatch.editedFields.includes("date")
            ? reconnectedMatch.date
            : incoming.date,
          amountCents: reconnectedMatch.amountCents,
          originalName: incoming.name,
          notes: reconnectedMatch.notes,
          tagIds: reconnectedMatch.tagIds,
          reviewed: reconnectedMatch.reviewed,
          hidden: reconnectedMatch.hidden,
          pending: false,
          splits: reconnectedMatch.splits,
        };
        await ctx.db.patch(reconnectedMatch._id, {
          ...fields,
          source: "plaid",
          plaidTransactionId: incoming.transactionId,
          pendingTransactionId: incoming.pendingTransactionId,
          removedFromBank: false,
          updatedAt: writeTimestamp,
          searchText: await refreshSearch(userCtx, fields, verified),
        });
        continue;
      }
      const normalizedName = normalize(incoming.merchant);
      // Resolves renamed and merged merchants through their old names too.
      let merchant =
        merchantsByName.get(normalizedName) ??
        (await findMerchantByName(ctx, item.userId, normalizedName));
      if (!merchant) {
        const id = await ctx.db.insert("merchants", {
          userId: item.userId,
          name: incoming.merchant,
          normalizedName,
          color: "#64748b",
          transactionCount: 0,
          ...(incoming.logoUrl ? { logoUrl: incoming.logoUrl } : {}),
        });
        merchant = (await ctx.db.get(id))!;
      } else if (
        incoming.logoUrl &&
        !merchant.logoUrl &&
        !merchant.logoStorageId &&
        !addedLogos.has(merchant._id)
      ) {
        await ctx.db.patch(merchant._id, { logoUrl: incoming.logoUrl });
        merchant = { ...merchant, logoUrl: incoming.logoUrl };
        addedLogos.add(merchant._id);
      }
      merchantsByName.set(normalizedName, merchant);
      rememberOwnedMerchant(verified, merchant);
      const categoryId = await defaultCategory(
        ctx,
        categoryCache,
        item.userId,
        incoming.category,
        incoming.amountCents,
      );
      verified.verifiedIds.add(categoryId);
      const fields = await applyRules(
        userCtx,
        {
          accountId: account._id,
          merchantId: merchant._id,
          categoryId,
          date: incoming.date,
          amountCents: incoming.amountCents,
          originalName: incoming.name,
          notes: "",
          tagIds: [],
          reviewed: !profile.reviewNew,
          hidden: false,
          pending: incoming.pending,
          splits: [],
        },
        [],
        (ruleContext ??= await loadRuleContext(userCtx)),
        verified,
      );
      await ctx.db.insert("transactions", {
        referenceCommit: ctx.db.vars.commitTs,
        ...fields,
        userId: item.userId,
        source: "plaid",
        plaidTransactionId: incoming.transactionId,
        ...(incoming.pendingTransactionId
          ? { pendingTransactionId: incoming.pendingTransactionId }
          : {}),
        updatedAt: writeTimestamp,
        editedFields: [],
        searchText: await refreshSearch(userCtx, fields, verified),
      });
      await changeMerchantCount(ctx, null, fields.merchantId, merchantDeltas);
    }
    await flushMerchantCountDeltas(ctx, merchantDeltas);
    return null;
  },
});
export const removeTransactions = internalMutation({
  args: { ...itemArgs, transactionIds: v.array(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await fenced(ctx, args);
    if (args.transactionIds.length > 100)
      throw new ConvexError(
        "Sync batches must contain at most 100 transactions.",
      );
    const merchantDeltas: MerchantCountDeltas = new Map();
    const accounts = new Map<Id<"accounts">, Doc<"accounts"> | null>();
    for (const plaidId of args.transactionIds) {
      const row = await ctx.db
        .query("transactions")
        .withIndex("by_userId_and_plaidTransactionId", (q) =>
          q.eq("userId", item.userId).eq("plaidTransactionId", plaidId),
        )
        .unique();
      if (row && !row.removedFromBank) {
        let account = accounts.get(row.accountId);
        if (account === undefined) {
          account = await ctx.db.get("accounts", row.accountId);
          accounts.set(row.accountId, account);
        }
        if (account?.itemId !== item._id) continue;
        await ctx.db.patch(row._id, {
          removedFromBank: true,
          updatedAt: Date.now(),
        });
        await changeMerchantCount(ctx, row.merchantId, null, merchantDeltas);
      }
    }
    await flushMerchantCountDeltas(ctx, merchantDeltas);
    return null;
  },
});
export const finish = internalMutation({
  args: {
    ...itemArgs,
    cursor: v.optional(v.string()),
    products: v.array(v.string()),
    warning: v.optional(v.string()),
    attention: v.optional(connectionAttention),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await fenced(ctx, args);
    // A product warning can ask for reconnect without ending access to the
    // whole Item. Show that request once and keep the underlying notice.
    const productReconnect = args.warning && args.attention === "reconnect";
    const issue = syncIssue(
      item.pendingReconnect && !productReconnect,
      args.warning,
      args.warning ? (args.attention ?? "wait") : undefined,
    );
    await ctx.db.patch(item._id, {
      cursor: args.cursor ?? item.cursor,
      products: args.products,
      syncedAt: Date.now(),
      syncLease: undefined,
      status: issue.error ? "error" : "connected",
      ...issue,
    });
    return null;
  },
});
export const fail = internalMutation({
  args: {
    ...itemArgs,
    error: v.string(),
    attention: v.optional(connectionAttention),
    accessEnded: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (item?.syncVersion === args.version && item.status !== "disconnected")
      await ctx.db.patch(item._id, {
        status: "error",
        ...syncFailure(
          item,
          args.error,
          args.attention ?? "reconnect",
          args.accessEnded,
        ),
        syncLease: undefined,
      });
    return null;
  },
});
export const disconnectStart = internalMutation({
  args: { itemId: v.id("plaidItems"), userId: v.id("users") },
  returns: schema.doc("plaidItems"),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (!item || item.userId !== args.userId)
      throw new ConvexError("This bank connection is unavailable.");
    await ctx.db.patch(item._id, {
      status: "disconnected",
      pendingReconnect: undefined,
      attention: undefined,
      error: item.status === "disconnected" ? item.error : undefined,
      syncVersion: (item.syncVersion ?? 0) + 1,
      syncLease: undefined,
    });
    // Disconnect changes data access, not the underlying bank accounts. Keep
    // cached balances and user account flags intact until explicitly edited.
    return item;
  },
});
export const disconnectFinish = internalMutation({
  args: { itemId: v.id("plaidItems"), error: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId);
    if (item?.status === "disconnected")
      await ctx.db.patch(item._id, {
        ...(args.error ? {} : { accessToken: "" }),
        error: args.error,
      });
    return null;
  },
});
export const webhook = internalMutation({
  args: {
    plaidItemId: v.string(),
    code: v.string(),
    errorCode: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db
      .query("plaidItems")
      .withIndex("by_plaidItemId", (q) => q.eq("plaidItemId", args.plaidItemId))
      .unique();
    if (!item || item.status === "disconnected") return null;
    const pending =
      args.code === "PENDING_DISCONNECT" || args.code === "PENDING_EXPIRATION";
    const code =
      pending || args.code === "USER_PERMISSION_REVOKED"
        ? args.code
        : args.errorCode;
    if (code) {
      await ctx.db.patch(item._id, {
        status: "error",
        ...(pending
          ? { pendingReconnect: true, ...syncIssue(true) }
          : syncFailure(
              item,
              safeError(code),
              errorAttention(code),
              isAccessEndedError(code),
            )),
        syncVersion: (item.syncVersion ?? 0) + 1,
        syncLease: undefined,
      });
      return null;
    }
    if (args.code === "LOGIN_REPAIRED" && item.attention === "reconnect")
      await ctx.db.patch("plaidItems", item._id, repairedItem(item));
    // DEFAULT_UPDATE also covers HOLDINGS and INVESTMENTS_TRANSACTIONS;
    // their signed webhooks refresh the same complete cached snapshot.
    await ctx.scheduler.runAfter(0, internal.plaid.syncItem, {
      itemId: item._id,
    });
    return null;
  },
});
export const sweep = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("plaidItems")
      .paginate({ cursor: args.cursor, numItems: 25 });
    for (const item of page.page)
      if (item.status !== "disconnected" && (item.syncLease ?? 0) < Date.now())
        await ctx.scheduler.runAfter(0, internal.plaid.syncItem, {
          itemId: item._id,
        });
    if (!page.isDone)
      await ctx.scheduler.runAfter(1000, internal.plaidInternal.sweep, {
        cursor: page.continueCursor,
      });
    return null;
  },
});
