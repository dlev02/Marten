import {
  bankProvider,
  connectionAttention,
  providerName,
  type BankProvider,
} from "./lib/bankProviders";
import { ConvexError, v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import {
  simplefinAccount,
  simplefinSelection,
  simplefinTransaction,
  simplefinHolding,
} from "./lib/simplefinApi";
import {
  resolveDefaultCategory,
  splitDriftMessage,
  type CategoryCache,
} from "./lib/accountSync";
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
} from "./lib/transactions";
import { normalize } from "./lib/finance";
import { samePatchFields } from "./lib/investmentData";
import { findMerchantByName } from "./lib/merchantAliases";

const LEASE_MS = 120000;
const MAX_BRIDGE_ACCOUNTS = 25;
const fenceArgs = {
  connectionId: v.id("simplefinConnections"),
  version: v.number(),
};
/** Real bank data is only ever imported into a signed-in, non-demo workspace. */
export async function requirePersonalWorkspace(
  ctx: Pick<QueryCtx, "db">,
  userId: Id<"users">,
) {
  const user = await ctx.db.get(userId);
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
  if (
    !user ||
    user.isAnonymous ||
    !profile ||
    profile.demo ||
    profile.deletionRequestedAt ||
    profile.clearingAt
  )
    throw new ConvexError(
      "Create a personal workspace before connecting a bank. The public demo cannot access real bank data.",
    );
}
/** One connection per user and provider; a reconnect replaces its access URL in place. */
export async function savedConnection(
  ctx: Pick<QueryCtx, "db">,
  userId: Id<"users">,
  provider: BankProvider = "simplefin",
) {
  const rows = await ctx.db
    .query("simplefinConnections")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(3);
  const matches = rows.filter(
    (row) => (row.provider ?? "simplefin") === provider,
  );
  if (rows.length > 2 || matches.length > 1)
    throw new ConvexError(
      "This workspace has duplicate connections for a bank service.",
    );
  return matches[0] ?? null;
}
export async function requireConnection(
  ctx: Pick<QueryCtx, "db">,
  userId: Id<"users">,
  provider: BankProvider = "simplefin",
): Promise<Doc<"simplefinConnections">> {
  await requirePersonalWorkspace(ctx, userId);
  const connection = await savedConnection(ctx, userId, provider);
  if (!connection)
    throw new ConvexError(
      `Connect ${providerName(provider)} before importing accounts.`,
    );
  return connection;
}
async function fenced(
  ctx: MutationCtx,
  args: { connectionId: Id<"simplefinConnections">; version: number },
) {
  const connection = await ctx.db.get(args.connectionId);
  if (
    !connection ||
    connection.status === "disconnected" ||
    connection.syncVersion !== args.version ||
    (connection.syncLease ?? 0) < Date.now()
  )
    throw new ConvexError(
      "This bank import was stopped or superseded. Try again.",
    );
  await requirePersonalWorkspace(ctx, connection.userId);
  await ctx.db.patch(connection._id, { syncLease: Date.now() + LEASE_MS });
  return connection;
}
/** Server-only: the stored access URL is returned so an action can open it. */
export const context = internalQuery({
  args: { userId: v.id("users"), provider: v.optional(bankProvider) },
  returns: v.object({
    connection: schema.doc("simplefinConnections"),
    accounts: v.array(schema.doc("accounts")),
    investmentActivity: v.boolean(),
  }),
  handler: async (ctx, { userId, provider }) => {
    const connection = await requireConnection(ctx, userId, provider);
    const accounts = await ctx.db
      .query("accounts")
      .withIndex("by_simplefinConnectionId", (q) =>
        q.eq("simplefinConnectionId", connection._id),
      )
      .take(101);
    if (accounts.length > 100)
      throw new ConvexError("This bank connection has too many accounts.");
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .unique();
    return {
      connection,
      accounts,
      investmentActivity: profile?.investmentActivity ?? false,
    };
  },
});
/** Context for previewing incoming bridge accounts against existing Marten accounts. */
export const previewContext = internalQuery({
  args: { userId: v.id("users"), provider: v.optional(bankProvider) },
  returns: v.object({
    connectionId: v.union(v.id("simplefinConnections"), v.null()),
    connectionAccounts: v.array(schema.doc("accounts")),
    ownedAccounts: v.array(schema.doc("accounts")),
    disconnectedItemIds: v.array(v.string()),
    disconnectedBridgeIds: v.array(v.string()),
  }),
  handler: async (ctx, { userId, provider }) => {
    await requirePersonalWorkspace(ctx, userId);
    const [connection, ownedAccounts, plaidItems, bridges] = await Promise.all([
      savedConnection(ctx, userId, provider),
      ctx.db
        .query("accounts")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .take(201),
      ctx.db
        .query("plaidItems")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .take(101),
      ctx.db
        .query("simplefinConnections")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .take(10),
    ]);
    return {
      connectionId: connection?._id ?? null,
      connectionAccounts: connection
        ? ownedAccounts.filter(
            (row) => row.simplefinConnectionId === connection._id,
          )
        : [],
      ownedAccounts,
      disconnectedItemIds: plaidItems
        .filter((row) => row.status === "disconnected")
        .map((row) => row._id),
      disconnectedBridgeIds: bridges
        .filter((row) => row.status === "disconnected")
        .map((row) => row._id),
    };
  },
});
/** Saves a freshly claimed access URL (already sealed by the action). */
export const store = internalMutation({
  args: {
    userId: v.id("users"),
    provider: v.optional(bankProvider),
    accessUrl: v.string(),
    host: v.string(),
  },
  returns: v.id("simplefinConnections"),
  handler: async (ctx, { userId, provider, accessUrl, host }) => {
    await requirePersonalWorkspace(ctx, userId);
    const now = Date.now();
    const existing = await savedConnection(ctx, userId, provider);
    if (existing) {
      // A new token supersedes any import fenced to the old one.
      await ctx.db.patch(existing._id, {
        accessUrl,
        host,
        status: "connected",
        syncVersion: existing.syncVersion + 1,
        syncLease: undefined,
        error: undefined,
        attention: undefined,
        updatedAt: now,
      });
      return existing._id;
    }
    return await ctx.db.insert("simplefinConnections", {
      userId,
      provider,
      accessUrl,
      host,
      status: "connected",
      syncVersion: 0,
      createdAt: now,
      updatedAt: now,
    });
  },
});
/** Records a problem on the connection without touching imported data. */
export const note = internalMutation({
  args: {
    connectionId: v.id("simplefinConnections"),
    expectedVersion: v.optional(v.number()),
    error: v.optional(v.string()),
    attention: v.optional(connectionAttention),
    providerErrors: v.optional(v.array(v.string())),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { connectionId, expectedVersion, error, attention, providerErrors },
  ) => {
    const connection = await ctx.db.get(connectionId);
    if (!connection || connection.status === "disconnected") return null;
    if (
      expectedVersion !== undefined &&
      connection.syncVersion !== expectedVersion
    )
      return null;
    if (
      error !== undefined &&
      connection.status === "syncing" &&
      (connection.syncLease ?? 0) > Date.now()
    )
      return null;
    await ctx.db.patch(connectionId, {
      ...(error !== undefined
        ? {
            error,
            status: "error" as const,
            attention: attention ?? "wait",
          }
        : {}),
      ...(providerErrors ? { providerErrors } : {}),
      updatedAt: Date.now(),
    });
    return null;
  },
});
/** Connections the daily catch-up should refresh: connected and not synced within 20 hours. */
export const due = internalQuery({
  args: { before: v.number() },
  returns: v.array(
    v.object({ userId: v.id("users"), provider: v.optional(bankProvider) }),
  ),
  handler: async (ctx, { before }) => {
    const rows = await ctx.db
      .query("simplefinConnections")
      .withIndex("by_status_and_syncedAt", (q) =>
        q.eq("status", "connected").gt("syncedAt", 0).lt("syncedAt", before),
      )
      .take(50);
    return rows.map((row) => ({ userId: row.userId, provider: row.provider }));
  },
});
const preparedAccount = v.object({
  selection: simplefinSelection,
  account: simplefinAccount,
  fromDate: v.string(),
});
export const begin = internalMutation({
  args: {
    userId: v.id("users"),
    accounts: v.array(preparedAccount),
    reconnect: v.boolean(),
    expectedVersion: v.number(),
    provider: v.optional(bankProvider),
  },
  returns: v.object({
    ...fenceArgs,
    mappings: v.array(
      v.object({
        externalId: v.string(),
        accountId: v.id("accounts"),
      }),
    ),
  }),
  handler: async (ctx, args) => {
    const connection = await requireConnection(ctx, args.userId, args.provider);
    if (connection.syncVersion !== args.expectedVersion)
      throw new ConvexError(
        "The bank connection changed while its data was loading. Review the accounts and try again.",
      );
    if (connection.status === "disconnected" && !args.reconnect)
      throw new ConvexError(
        "Bank imports are stopped. Review and import accounts to resume.",
      );
    if ((connection.syncLease ?? 0) > Date.now())
      throw new ConvexError(
        "A bank import is already running. Wait for it to finish.",
      );
    if (!args.accounts.length || args.accounts.length > 25)
      throw new ConvexError("Import between 1 and 25 bank accounts at a time.");
    if (
      new Set(args.accounts.map((row) => row.account.externalId)).size !==
      args.accounts.length
    )
      throw new ConvexError("Select each bank account once.");
    const version = connection.syncVersion + 1;
    const connectionId = connection._id;
    await ctx.db.patch(connectionId, {
      status: "syncing",
      syncVersion: version,
      syncLease: Date.now() + LEASE_MS,
      error: undefined,
      updatedAt: Date.now(),
    });
    const mappings: {
      externalId: string;
      accountId: Id<"accounts">;
    }[] = [];
    const selectedTargets = new Set<string>();
    let ownedAccountCount: number | undefined;
    let mappedAccountCount: number | undefined;
    const today = new Date().toISOString().slice(0, 10);
    const incomingIds = new Set(args.accounts.map((row) => row.account.externalId));
    for (const { selection, account: incoming, fromDate } of args.accounts) {
      if (
        selection.externalAccountId !== incoming.externalId ||
        selection.kind !== incoming.kind
      )
        throw new ConvexError("Review the bank account selection again.");
      const existing = await ctx.db
        .query("accounts")
        .withIndex("by_simplefinConnectionId_and_simplefinAccountId", (q) =>
          q
            .eq("simplefinConnectionId", connectionId)
            .eq("simplefinAccountId", incoming.externalId),
        )
        .unique();
      const target = selection.targetAccountId
        ? selection.targetAccountId === existing?._id
          ? existing
          : await ctx.db.get(selection.targetAccountId)
        : existing;
      if (
        selection.targetAccountId &&
        (!target || target.userId !== args.userId)
      )
        throw new ConvexError("The selected Marten account is unavailable.");
      if (existing && target?._id !== existing._id)
        throw new ConvexError(
          "This bank account is already imported. Use its existing Marten account.",
        );
      const addsConnectionAccount =
        !existing && target?.simplefinConnectionId !== connectionId;
      if (addsConnectionAccount) {
        if (mappedAccountCount === undefined) {
          mappedAccountCount = (
            await ctx.db
              .query("accounts")
              .withIndex("by_simplefinConnectionId", (q) =>
                q.eq("simplefinConnectionId", connectionId),
              )
              .take(MAX_BRIDGE_ACCOUNTS + 1)
          ).length;
        }
        if (mappedAccountCount >= MAX_BRIDGE_ACCOUNTS)
          throw new ConvexError(
            `This connection supports up to ${MAX_BRIDGE_ACCOUNTS} mapped accounts. Stop syncing an unused account before importing another.`,
          );
      }
      if (!target) {
        if (ownedAccountCount === undefined) {
          const ownedAccounts = await ctx.db
            .query("accounts")
            .withIndex("by_userId", (q) => q.eq("userId", args.userId))
            .take(201);
          ownedAccountCount = ownedAccounts.length;
        }
        if (ownedAccountCount >= 200)
          throw new ConvexError(
            "This workspace supports up to 200 accounts. Map an existing account before importing another.",
          );
      }
      if (target && selectedTargets.has(target._id))
        throw new ConvexError(
          "Map each bank account to a different Marten account.",
        );
      let remapped = false;
      if (target) {
        selectedTargets.add(target._id);
        if (target.mergeState)
          throw new ConvexError(
            `Finish merging ${target.name} before importing into it.`,
          );
        // Choosing a stopped account resumes it. Its history overlaps the
        // import, so match saved purchases rather than refusing the range.
        if (target.syncDetached) remapped = true;
        if (
          target.simplefinConnectionId &&
          target.simplefinConnectionId !== connectionId
        ) {
          const otherBridge = await ctx.db.get(target.simplefinConnectionId);
          if (otherBridge && otherBridge.status !== "disconnected")
            throw new ConvexError(
              "Remove the previous bank connection before mapping this account to another provider. Your saved history will stay.",
            );
          remapped = true;
        }
        if (target.closed)
          throw new ConvexError(
            "Reopen this Marten account before importing into it.",
          );
        if (target.kind !== incoming.kind || target.currency !== "USD")
          throw new ConvexError(
            "Choose a Marten account with the same account type and USD currency.",
          );
        const plaid = target.itemId ? await ctx.db.get(target.itemId) : null;
        if (plaid && plaid.status !== "disconnected")
          throw new ConvexError(
            "Disconnect this account's Plaid connection before mapping it to this provider.",
          );
        if (
          target.simplefinAccountId &&
          target.simplefinAccountId !== incoming.externalId
        ) {
          // Allow remapping a rotated externalId onto its existing account as
          // long as the old ID isn't also being imported in this same batch.
          if (incomingIds.has(target.simplefinAccountId))
            throw new ConvexError(
              "This Marten account is mapped to a different bank account.",
            );
          remapped = true;
        }
        if (!target.simplefinAccountId && !remapped) {
          // Existing manual/Plaid history: allow adopting disconnected Plaid or
          // previously-synced accounts with duplicate-transaction reconciliation.
          if (plaid?.status === "disconnected") {
            remapped = true;
          } else {
            const latest = await ctx.db
              .query("transactions")
              .withIndex("by_userId_and_accountId_and_date", (q) =>
                q.eq("userId", args.userId).eq("accountId", target._id),
              )
              .order("desc")
              .first();
            if (latest && latest.date >= fromDate)
              throw new ConvexError(
                `Start the bank import after ${latest.date} for ${target.name}. This keeps its existing history from being counted twice.`,
              );
          }
        }
      }
      const data = {
        balanceCents: incoming.balanceCents,
        currency: incoming.currency,
        availableCents: incoming.availableCents,
        simplefinConnectionId: connectionId,
        bankProvider: connection.provider ?? "simplefin",
        connectionProvider: incoming.connectionProvider,
        ...(incoming.logoUrl ? { logoUrl: incoming.logoUrl } : {}),
        simplefinAccountId: incoming.externalId,
        simplefinImportFromDate:
          target?.simplefinImportFromDate &&
          target.simplefinImportFromDate < fromDate
            ? target.simplefinImportFromDate
            : fromDate,
        simplefinUpdatedAt: incoming.lastUpdated,
        ...(remapped ? { reconciledAt: Date.now() } : {}),
        itemId: undefined,
        plaidAccountId: undefined,
        manual: false,
        syncDetached: undefined,
        detachedItemId: undefined,
        detachedProvider: undefined,
        presentInLastSync: true,
        updatedAt: Date.now(),
      };
      let accountId: Id<"accounts">;
      if (target) {
        accountId = target._id;
        await ctx.db.patch(accountId, {
          ...data,
          ...(target.institution === "Manual"
            ? { institution: incoming.institution }
            : {}),
        });
      } else
        accountId = await ctx.db.insert("accounts", {
          ...data,
          userId: args.userId,
          name: incoming.name,
          institution: incoming.institution,
          mask: incoming.mask,
          kind: incoming.kind,
          subtype: incoming.subtype,
          hidden: false,
          excludeNetWorth: false,
          closed: false,
        });
      const snapshot = await ctx.db
        .query("balances")
        .withIndex("by_accountId_and_date", (q) =>
          q.eq("accountId", accountId).eq("date", today),
        )
        .unique();
      if (snapshot) {
        if (snapshot.balanceCents !== incoming.balanceCents)
          await ctx.db.patch(snapshot._id, {
            balanceCents: incoming.balanceCents,
          });
      } else
        await ctx.db.insert("balances", {
          userId: args.userId,
          accountId,
          date: today,
          balanceCents: incoming.balanceCents,
        });
      mappings.push({
        externalId: incoming.externalId,
        accountId,
      });
      if (!target && ownedAccountCount !== undefined) ownedAccountCount++;
      if (addsConnectionAccount && mappedAccountCount !== undefined)
        mappedAccountCount++;
    }
    return { connectionId, version, mappings };
  },
});
async function defaultCategory(
  ctx: MutationCtx,
  cache: CategoryCache,
  userId: Id<"users">,
  description: string,
  hint: string,
) {
  const key = normalize(description);
  const transfer =
    /\b(transfer|autopay|automatic payment|payment thank you|online payment|card payment)\b/.test(
      key,
    );
  const income =
    /\b(payroll|direct dep|direct deposit|salary|interest paid|interest payment|dividend)\b/.test(
      key,
    );
  const kind: Doc<"groups">["kind"] = transfer
    ? "transfer"
    : income
      ? "income"
      : "expense";
  const hints =
    kind === "expense" && hint
      ? hint === "Fuel"
        ? [hint, "Gas"]
        : [hint]
      : undefined;
  const name = transfer ? "Transfers" : income ? "Income" : "Uncategorized";
  return resolveDefaultCategory(ctx, cache, userId, { kind, name, hints });
}
export const ingest = internalMutation({
  args: {
    ...fenceArgs,
    accountId: v.id("accounts"),
    transactions: v.array(simplefinTransaction),
    // Bank IDs elsewhere in this import that this batch must not adopt.
    twinIds: v.optional(v.array(v.string())),
  },
  returns: v.object({ imported: v.number(), updated: v.number() }),
  handler: async (ctx, args) => {
    const connection = await fenced(ctx, args);
    const account = await ctx.db.get(args.accountId);
    if (
      !account ||
      account.userId !== connection.userId ||
      account.simplefinConnectionId !== connection._id
    )
      throw new ConvexError(
        "This bank account mapping changed. Review the account before retrying.",
      );
    if (args.transactions.length > 100)
      throw new ConvexError("Import at most 100 transactions per batch.");
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", connection.userId))
      .unique();
    const userCtx = { ...ctx, userId: connection.userId };
    const merchantDeltas: MerchantCountDeltas = new Map();
    const verified = createVerifiedRefs();
    const merchantsByName = new Map<string, Doc<"merchants">>();
    verified.verifiedIds.add(account._id);
    const categoryCache: CategoryCache = {};
    let ruleContext: RuleContext | undefined;
    const twins = new Set(args.twinIds);
    const source = connection.provider ?? "simplefin";
    let imported = 0,
      updated = 0;
    for (const incoming of args.transactions) {
      if (
        incoming.externalAccountId !== account.simplefinAccountId ||
        incoming.date < (account.simplefinImportFromDate ?? "0000")
      )
        throw new ConvexError(
          "The bank transaction is outside this account's import range.",
        );
      const existing = await ctx.db
        .query("transactions")
        .withIndex("by_accountId_and_simplefinTransactionId", (q) =>
          q
            .eq("accountId", account._id)
            .eq("simplefinTransactionId", incoming.externalId),
        )
        .unique();
      if (existing) {
        if (
          existing.userId !== connection.userId ||
          (existing.source !== source && existing.source !== "plaid")
        )
          throw new ConvexError(
            "This bank transaction identity is unavailable.",
          );
        let categoryId = existing.categoryId;
        // Only enrich an untouched fallback. Reviewed, split, manually edited,
        // and already categorized transactions retain their chosen category.
        if (
          incoming.category &&
          !existing.reviewed &&
          !existing.splits.length &&
          !existing.splitDraft?.length &&
          !existing.editedFields.includes("categoryId")
        ) {
          const category = await ctx.db.get(existing.categoryId);
          if (
            category?.userId === connection.userId &&
            normalize(category.name) === "uncategorized"
          ) {
            categoryId = await defaultCategory(
              ctx,
              categoryCache,
              connection.userId,
              incoming.name,
              incoming.category,
            );
            verified.verifiedIds.add(categoryId);
          }
        }
        // Retries keep the user's edits, notes, tags, receipts and review state.
        const fields: TransactionFields = {
          accountId: existing.accountId,
          merchantId: existing.merchantId,
          categoryId,
          date: existing.editedFields.includes("date")
            ? existing.date
            : incoming.date,
          amountCents: existing.editedFields.includes("amountCents")
            ? existing.amountCents
            : incoming.amountCents,
          originalName: incoming.name,
          notes: existing.notes,
          tagIds: existing.tagIds,
          reviewed: existing.reviewed,
          hidden: existing.hidden,
          pending: false,
          splits: existing.splits,
        };
        let splitDraft = existing.splitDraft;
        if (
          fields.splits.length &&
          fields.splits.reduce((sum, split) => sum + split.amountCents, 0) !==
            fields.amountCents
        ) {
          splitDraft = fields.splits;
          fields.splits = [];
          fields.reviewed = false;
          await ctx.db.insert("activity", {
            userId: connection.userId,
            transactionId: existing._id,
            message: splitDriftMessage(existing.amountCents, fields.amountCents),
          });
        }
        await ctx.db.patch(existing._id, {
          ...fields,
          source,
          referenceCommit: ctx.db.vars.commitTs,
          splitDraft,
          removedFromBank: false,
          updatedAt: Date.now(),
          searchText: await refreshSearch(userCtx, fields, verified),
        });
        if (existing.removedFromBank)
          await changeMerchantCount(
            ctx,
            null,
            existing.merchantId,
            merchantDeltas,
          );
        updated++;
        continue;
      }
      const nearby = await loadNearbyTransactions(
        userCtx,
        account._id,
        incoming.date,
      );
      // A spreadsheet row for this purchase (imported before the bridge was
      // connected) becomes the provider's row and keeps its annotations.
      const spreadsheetRow = await findMatchingTransaction(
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
      if (spreadsheetRow) {
        const fields: TransactionFields = {
          accountId: spreadsheetRow.accountId,
          merchantId: spreadsheetRow.merchantId,
          categoryId: spreadsheetRow.categoryId,
          date: spreadsheetRow.editedFields.includes("date")
            ? spreadsheetRow.date
            : incoming.date,
          amountCents: spreadsheetRow.amountCents,
          originalName: incoming.name,
          notes: spreadsheetRow.notes,
          tagIds: spreadsheetRow.tagIds,
          reviewed: spreadsheetRow.reviewed,
          hidden: spreadsheetRow.hidden,
          pending: false,
          splits: spreadsheetRow.splits,
        };
        await ctx.db.patch(spreadsheetRow._id, {
          ...fields,
          source: connection.provider ?? "simplefin",
          simplefinTransactionId: incoming.externalId,
          removedFromBank: false,
          updatedAt: Date.now(),
          searchText: await refreshSearch(userCtx, fields, verified),
        });
        updated++;
        continue;
      }
      // After remapping a rotated account ID or switching providers, adopt
      // matching prior posted transactions instead of duplicating them.
      // History merged in from a retired copy is adopted the same way.
      const reconnectedRow = await findBankDuplicateTransaction(
        userCtx,
        {
          accountId: account._id,
          date: incoming.date,
          amountCents: incoming.amountCents,
          originalName: incoming.name,
          merchantName: incoming.merchant,
        },
        (row) =>
          !(
            row.simplefinTransactionId && twins.has(row.simplefinTransactionId)
          ) &&
          canAdoptBankRow(
            row,
            { date: incoming.date, source },
            account.reconciledAt,
          ),
        nearby,
      );
      const writeTimestamp = account.reconciledAt
        ? Math.max(Date.now(), account.reconciledAt + 1)
        : Date.now();
      if (reconnectedRow) {
        const fields: TransactionFields = {
          accountId: reconnectedRow.accountId,
          merchantId: reconnectedRow.merchantId,
          categoryId: reconnectedRow.categoryId,
          date: reconnectedRow.editedFields.includes("date")
            ? reconnectedRow.date
            : incoming.date,
          amountCents: reconnectedRow.amountCents,
          originalName: incoming.name,
          notes: reconnectedRow.notes,
          tagIds: reconnectedRow.tagIds,
          reviewed: reconnectedRow.reviewed,
          hidden: reconnectedRow.hidden,
          pending: false,
          splits: reconnectedRow.splits,
        };
        await ctx.db.patch(reconnectedRow._id, {
          ...fields,
          source: connection.provider ?? "simplefin",
          simplefinTransactionId: incoming.externalId,
          removedFromBank: false,
          updatedAt: writeTimestamp,
          searchText: await refreshSearch(userCtx, fields, verified),
        });
        updated++;
        continue;
      }
      const normalizedName = normalize(incoming.merchant);
      // Resolves renamed and merged merchants through their old names too.
      let merchant =
        merchantsByName.get(normalizedName) ??
        (await findMerchantByName(ctx, connection.userId, normalizedName));
      if (!merchant) {
        const merchantId = await ctx.db.insert("merchants", {
          userId: connection.userId,
          name: incoming.merchant,
          normalizedName,
          color: "#64748b",
          transactionCount: 0,
        });
        merchant = (await ctx.db.get(merchantId))!;
      }
      merchantsByName.set(normalizedName, merchant);
      rememberOwnedMerchant(verified, merchant);
      const categoryId = await defaultCategory(
        ctx,
        categoryCache,
        connection.userId,
        incoming.name,
        incoming.category,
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
          reviewed: !(profile?.reviewNew ?? true),
          hidden: false,
          pending: false,
          splits: [],
        },
        [],
        (ruleContext ??= await loadRuleContext(userCtx)),
        verified,
      );
      await ctx.db.insert("transactions", {
        referenceCommit: ctx.db.vars.commitTs,
        ...fields,
        userId: connection.userId,
        source: connection.provider ?? "simplefin",
        simplefinTransactionId: incoming.externalId,
        editedFields: [],
        updatedAt: writeTimestamp,
        searchText: await refreshSearch(userCtx, fields, verified),
      });
      await changeMerchantCount(ctx, null, fields.merchantId, merchantDeltas);
      imported++;
    }
    await flushMerchantCountDeltas(ctx, merchantDeltas);
    return { imported, updated };
  },
});
/** Publish a complete account snapshot atomically; malformed or missing arrays never clear positions. */
export const ingestHoldings = internalMutation({
  args: {
    ...fenceArgs,
    accountId: v.id("accounts"),
    holdings: v.array(simplefinHolding),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const connection = await fenced(ctx, args);
    const account = await ctx.db.get(args.accountId);
    if (
      !account ||
      account.userId !== connection.userId ||
      account.simplefinConnectionId !== connection._id ||
      account.kind !== "investment"
    )
      throw new ConvexError("This investment account is unavailable.");
    if (args.holdings.length > 1000)
      throw new ConvexError("Import up to 1,000 holdings per account.");
    const saved = await ctx.db
      .query("investmentHoldings")
      .withIndex("by_userId_and_accountId", (q) =>
        q.eq("userId", connection.userId).eq("accountId", args.accountId),
      )
      .take(1001);
    if (saved.length > 1000)
      throw new ConvexError("This account has too many saved holdings.");
    const previous = new Map<
      string,
      {
        holding: Doc<"investmentHoldings">;
        security: Doc<"investmentSecurities">;
      }
    >();
    for (const holding of saved) {
      if (holding.simplefinConnectionId !== connection._id) continue;
      const security = await ctx.db.get(holding.securityId);
      if (
        !security ||
        security.userId !== connection.userId ||
        security.simplefinConnectionId !== connection._id
      )
        throw new ConvexError(
          "Saved investment details could not be verified.",
        );
      previous.set(security.providerSecurityId, { holding, security });
    }
    const seen = new Set<string>();
    for (const row of args.holdings) {
      if (
        !row.id ||
        seen.has(row.id) ||
        !Number.isSafeInteger(row.valueCents) ||
        !Number.isFinite(row.quantity) ||
        (row.price !== null && (!Number.isFinite(row.price) || row.price < 0))
      )
        throw new ConvexError(
          "The investment snapshot contains invalid or duplicate positions.",
        );
      seen.add(row.id);
      const before = previous.get(row.id);
      const security = {
        userId: connection.userId,
        simplefinConnectionId: connection._id,
        providerSecurityId: row.id,
        name: row.name,
        ticker: row.symbol,
        type: "other",
        currency: row.currency,
        isCashEquivalent: false,
        closePrice: null,
        closePriceDate: null,
        cusip: null,
        isin: null,
      };
      const securityId =
        before?.security._id ??
        (await ctx.db.insert("investmentSecurities", security));
      if (before && !samePatchFields(before.security, security))
        await ctx.db.patch(securityId, security);
      const position = {
        userId: connection.userId,
        simplefinConnectionId: connection._id,
        accountId: account._id,
        securityId,
        quantity: row.quantity,
        valueCents: row.valueCents,
        price: row.price,
        currency: row.currency,
        basisCents: null,
        priceDate: null,
        syncedAt: Date.now(),
      };
      if (before) await ctx.db.patch(before.holding._id, position);
      else await ctx.db.insert("investmentHoldings", position);
    }
    for (const [id, before] of previous)
      if (!seen.has(id)) {
        await ctx.db.delete(before.holding._id);
        await ctx.db.delete(before.security._id);
      }
    // Positions kept from an earlier connection stood in until this snapshot.
    const orphanSecurityIds = new Set<Id<"investmentSecurities">>();
    for (const holding of saved) {
      if (holding.simplefinConnectionId === connection._id) continue;
      await ctx.db.delete(holding._id);
      if (holding.simplefinConnectionId)
        orphanSecurityIds.add(holding.securityId);
    }
    for (const securityId of orphanSecurityIds) {
      const security = await ctx.db.get(securityId);
      if (
        !security ||
        security.userId !== connection.userId ||
        !security.simplefinConnectionId ||
        security.simplefinConnectionId === connection._id
      )
        continue;
      const stillUsed = await ctx.db
        .query("investmentHoldings")
        .withIndex("by_userId", (q) => q.eq("userId", connection.userId))
        .filter((q) => q.eq(q.field("securityId"), securityId))
        .first();
      if (!stillUsed) await ctx.db.delete(securityId);
    }
    return null;
  },
});
export const finish = internalMutation({
  args: {
    ...fenceArgs,
    fromDate: v.string(),
    toDate: v.string(),
    accountIds: v.optional(v.array(v.id("accounts"))),
    warning: v.string(),
    providerErrors: v.array(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const connection = await fenced(ctx, args);
    const now = Date.now();
    const syncedIds = args.accountIds ?? [];
    const syncedSet = new Set<string>(syncedIds);
    for (const accountId of syncedIds) {
      const account = await ctx.db.get(accountId);
      if (
        account &&
        account.userId === connection.userId &&
        account.simplefinConnectionId === connection._id
      )
        await ctx.db.patch(accountId, { lastSyncedAt: now });
    }
    let coveredTo = args.toDate;
    if (syncedIds.length) {
      const connectionAccounts = await ctx.db
        .query("accounts")
        .withIndex("by_simplefinConnectionId", (q) =>
          q.eq("simplefinConnectionId", connection._id),
        )
        .take(101);
      for (const account of connectionAccounts) {
        if (account.closed || syncedSet.has(account._id)) continue;
        const accountDate = account.lastSyncedAt
          ? new Date(account.lastSyncedAt).toISOString().slice(0, 10)
          : (account.simplefinImportFromDate ?? connection.toDate);
        if (accountDate && accountDate < coveredTo) coveredTo = accountDate;
      }
    }
    await ctx.db.patch(connection._id, {
      status: "connected",
      syncedAt: now,
      syncLease: undefined,
      fromDate:
        connection.fromDate && connection.fromDate < args.fromDate
          ? connection.fromDate
          : args.fromDate,
      toDate: coveredTo,
      warning: args.warning,
      providerErrors: args.providerErrors,
      error: undefined,
      attention: undefined,
      updatedAt: now,
    });
    return null;
  },
});
export const fail = internalMutation({
  args: {
    ...fenceArgs,
    error: v.string(),
    attention: v.optional(connectionAttention),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (
      connection &&
      connection.syncVersion === args.version &&
      connection.status !== "disconnected"
    )
      await ctx.db.patch(connection._id, {
        status: "error",
        syncLease: undefined,
        error: args.error,
        attention: args.attention ?? "wait",
        updatedAt: Date.now(),
      });
    return null;
  },
});
