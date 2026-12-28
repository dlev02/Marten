import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { normalize } from "./finance";

type Read = Pick<QueryCtx, "db">;
type Exclusion = NonNullable<Doc<"plaidItems">["excludedAccounts"]>[number];

export const MAX_EXCLUDED_ACCOUNTS = 100;

export function excludedAccountIds(
  item: Pick<Doc<"plaidItems">, "excludedAccounts">,
): Set<string> {
  return new Set(item.excludedAccounts?.map((row) => row.plaidAccountId));
}
/** One entry per Plaid account; the newest entry that names an account wins. */
export function withExclusions(
  current: Exclusion[] = [],
  added: Exclusion[],
): Exclusion[] {
  const byId = new Map(current.map((row) => [row.plaidAccountId, row]));
  for (const row of added)
    if (row.accountId || !byId.has(row.plaidAccountId))
      byId.set(row.plaidAccountId, row);
  // Dropping an old entry would quietly bring a stopped account back.
  if (byId.size > MAX_EXCLUDED_ACCOUNTS)
    throw new ConvexError(
      `This bank connection already has ${MAX_EXCLUDED_ACCOUNTS} stopped accounts. Disconnect it in Settings → Institutions and add the bank again.`,
    );
  return [...byId.values()];
}
/**
 * Former Plaid IDs of accounts that now sync under another ID. The bank can
 * keep returning the old copy; it is not a separate account.
 */
export function redundantAliases(accounts: Doc<"accounts">[]): Set<string> {
  const current = new Set(accounts.map((row) => row.plaidAccountId));
  return new Set(
    accounts
      .flatMap((row) => row.previousPlaidAccountIds ?? [])
      .filter((id) => !current.has(id)),
  );
}
/** Former IDs to remember once `account` starts syncing as `nextId`. */
export function rotatedPlaidIds(account: Doc<"accounts">, nextId: string) {
  const ids = new Set(account.previousPlaidAccountIds);
  if (account.plaidAccountId) ids.add(account.plaidAccountId);
  ids.delete(nextId);
  return ids.size ? [...ids].slice(-10) : undefined;
}

export async function accountConnections(ctx: Read, account: Doc<"accounts">) {
  const [item, bridge] = await Promise.all([
    account.itemId ? ctx.db.get(account.itemId) : null,
    account.simplefinConnectionId
      ? ctx.db.get(account.simplefinConnectionId)
      : null,
  ]);
  return { item, bridge };
}
export async function isSyncing(ctx: Read, account: Doc<"accounts">) {
  const { item, bridge } = await accountConnections(ctx, account);
  const now = Date.now();
  return (item?.syncLease ?? 0) > now || (bridge?.syncLease ?? 0) > now;
}
/** Other accounts still syncing through the same Item or bridge connection. */
async function syncingSiblings(
  ctx: Read,
  account: Doc<"accounts">,
): Promise<Doc<"accounts">[]> {
  const { itemId, simplefinConnectionId } = account;
  const rows = itemId
    ? await ctx.db
        .query("accounts")
        .withIndex("by_itemId", (q) => q.eq("itemId", itemId))
        .take(201)
    : simplefinConnectionId
      ? await ctx.db
          .query("accounts")
          .withIndex("by_simplefinConnectionId", (q) =>
            q.eq("simplefinConnectionId", simplefinConnectionId),
          )
          .take(201)
      : [];
  return rows.filter(
    (row) => row._id !== account._id && !row.manual && !row.mergeState,
  );
}
/** Invalidates work already fetched for a connection, including a bridge read that has no lease yet. */
function superseded(row: {
  syncVersion?: number;
  status: string;
  pendingReconnect?: boolean;
}) {
  const status: "error" | "connected" = row.pendingReconnect
    ? "error"
    : "connected";
  return {
    syncVersion: (row.syncVersion ?? 0) + 1,
    syncLease: undefined,
    ...(row.status === "syncing" ? { status } : {}),
  };
}
/**
 * Disconnects one account from its bank connection while the connection's
 * other accounts keep syncing. Everything commits in the caller's mutation, so
 * a sync can never observe an account that is stopped but not yet excluded.
 */
export async function stopAccountSync(
  ctx: MutationCtx,
  account: Doc<"accounts">,
  reason: Exclusion["reason"],
) {
  const now = Date.now();
  const { item, bridge } = await accountConnections(ctx, account);
  const siblings = await syncingSiblings(ctx, account);
  const detached = reason === "detached";
  let detachedItemId: Id<"plaidItems"> | undefined;
  if (item) {
    const lastOpen = !siblings.some((row) => !row.closed);
    if (detached && item.status !== "disconnected" && lastOpen)
      throw new ConvexError(
        `This is the last syncing account at ${item.institution}. Disconnect the bank in Settings → Institutions instead.`,
      );
    const inUse = new Set(
      siblings.flatMap((row) => [
        row.plaidAccountId,
        ...(row.previousPlaidAccountIds ?? []),
      ]),
    );
    const added: Exclusion[] = [
      ...(account.previousPlaidAccountIds ?? [])
        .filter((id) => id !== account.plaidAccountId && !inUse.has(id))
        .map((plaidAccountId) => ({ plaidAccountId, reason, at: now })),
      ...(account.plaidAccountId
        ? [
            {
              plaidAccountId: account.plaidAccountId,
              // A merged account is deleted, so only a stopped one is named.
              ...(detached ? { accountId: account._id } : {}),
              reason,
              at: now,
            },
          ]
        : []),
    ];
    await ctx.db.patch(item._id, {
      excludedAccounts: withExclusions(item.excludedAccounts, added),
      ...superseded(item),
    });
    if (detached && item.status !== "disconnected") detachedItemId = item._id;
  }
  if (bridge) {
    const lastOpen = !siblings.some((row) => !row.closed);
    await ctx.db.patch(bridge._id, {
      ...superseded(bridge),
      // With nothing left to import, stop asking the provider. The credential
      // stays so the owner can review accounts and start again.
      ...(lastOpen && bridge.status !== "disconnected"
        ? {
            status: "disconnected" as const,
            error: undefined,
            attention: undefined,
          }
        : bridge.status === "error" && bridge.attention !== "reconnect"
          ? // The stopped account may be what failed, and the daily catch-up
            // skips connections in error. A real problem reports itself again.
            {
              status: "connected" as const,
              error: undefined,
              attention: undefined,
            }
          : {}),
      updatedAt: now,
    });
  }
  // A stopped account being merged away can no longer be resumed.
  if (!detached && account.detachedItemId) {
    const former = await ctx.db.get(account.detachedItemId);
    if (former?.excludedAccounts)
      await ctx.db.patch(former._id, {
        excludedAccounts: former.excludedAccounts.map(
          ({ accountId, ...entry }) =>
            accountId === account._id
              ? { ...entry, reason: "merged" as const }
              : { ...entry, ...(accountId ? { accountId } : {}) },
        ),
      });
  }
  if (!item && !bridge && !account.syncDetached && account.manual) return;
  await ctx.db.patch(account._id, {
    manual: true,
    itemId: undefined,
    plaidAccountId: undefined,
    previousPlaidAccountIds: undefined,
    simplefinConnectionId: undefined,
    simplefinAccountId: undefined,
    simplefinImportFromDate: undefined,
    simplefinUpdatedAt: undefined,
    bankProvider: undefined,
    connectionProvider: undefined,
    presentInLastSync: undefined,
    syncDetached: true,
    detachedItemId,
    detachedProvider:
      detached && bridge ? (bridge.provider ?? "simplefin") : undefined,
    updatedAt: now,
  });
}
/** The Item patch that lets a stopped account sync again. */
export function resumedItem(item: Doc<"plaidItems">, entry: Exclusion) {
  // Former IDs recorded by the same stop go back to being aliases, so the bank
  // returning one still finds this account.
  const formerIds = (item.excludedAccounts ?? [])
    .filter(
      (row) =>
        !row.accountId && row.reason === "detached" && row.at === entry.at,
    )
    .map((row) => row.plaidAccountId);
  const restored = new Set([entry.plaidAccountId, ...formerIds]);
  return {
    item: {
      excludedAccounts: item.excludedAccounts?.filter(
        (row) => !restored.has(row.plaidAccountId),
      ),
      ...superseded(item),
      // Replay from the start: the cursor moved past what was skipped while
      // stopped. Saved rows match by bank ID, so nothing is duplicated.
      cursor: undefined,
    },
    previousPlaidAccountIds: formerIds.length ? formerIds : undefined,
  };
}

const CLEANUP_BATCH = 100;
/** Unlinks saved positions and activity from the connection in bounded steps, keeping the rows. */
export async function releaseInvestments(
  ctx: MutationCtx,
  account: Doc<"accounts">,
) {
  const [holdings, events] = await Promise.all([
    ctx.db
      .query("investmentHoldings")
      .withIndex("by_userId_and_accountId", (q) =>
        q.eq("userId", account.userId).eq("accountId", account._id),
      )
      .filter((q) =>
        q.or(
          q.neq(q.field("itemId"), undefined),
          q.neq(q.field("simplefinConnectionId"), undefined),
        ),
      )
      .take(CLEANUP_BATCH + 1),
    ctx.db
      .query("investmentTransactions")
      .withIndex("by_userId_and_accountId_and_date", (q) =>
        q.eq("userId", account.userId).eq("accountId", account._id),
      )
      .filter((q) => q.neq(q.field("itemId"), undefined))
      .take(CLEANUP_BATCH + 1),
  ]);
  for (const row of holdings.slice(0, CLEANUP_BATCH))
    await ctx.db.patch(row._id, {
      itemId: undefined,
      simplefinConnectionId: undefined,
    });
  for (const row of events.slice(0, CLEANUP_BATCH))
    await ctx.db.patch(row._id, { itemId: undefined });
  return {
    done: holdings.length <= CLEANUP_BATCH && events.length <= CLEANUP_BATCH,
    updated:
      Math.min(holdings.length, CLEANUP_BATCH) +
      Math.min(events.length, CLEANUP_BATCH),
  };
}

export type CategoryCache = {
  categories?: Omit<Doc<"categories">, "_creationTime">[];
  groups?: Omit<Doc<"groups">, "_creationTime">[];
};

const MAX_CATEGORIES = 500;
const MAX_GROUPS = 200;

export function splitDriftMessage(previousCents: number, nextCents: number) {
  return `The bank changed the amount from ${(previousCents / 100).toFixed(2)} to ${(nextCents / 100).toFixed(2)} USD. Your original split allocations are saved for review. Reports use the posted total until the split is reconciled.`;
}

/**
 * Resolves an enabled category matching name and group kind, or creates the
 * fallback category (and its group if absent) within workspace bounds.
 */
export async function resolveDefaultCategory(
  ctx: MutationCtx,
  cache: CategoryCache,
  userId: Id<"users">,
  options: {
    kind: Doc<"groups">["kind"];
    name: string;
    hints?: string[];
  },
): Promise<Id<"categories">> {
  const categories = (cache.categories ??= await ctx.db
    .query("categories")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(MAX_CATEGORIES + 1));
  if (categories.length > MAX_CATEGORIES)
    throw new ConvexError(
      "This workspace has too many categories to safely apply bank import rules.",
    );
  const groups = (cache.groups ??= await ctx.db
    .query("groups")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(MAX_GROUPS + 1));
  if (groups.length > MAX_GROUPS)
    throw new ConvexError("This workspace has too many category groups.");
  const groupIdsForKind = new Set<string>(
    groups.filter((g) => g.kind === options.kind).map((g) => g._id),
  );
  const findEnabled = (candidateName: string) => {
    const normalized = normalize(candidateName);
    return categories.find(
      (c) =>
        c.enabled &&
        normalize(c.name) === normalized &&
        groupIdsForKind.has(c.groupId),
    );
  };
  for (const hint of options.hints ?? []) {
    const matched = findEnabled(hint);
    if (matched) return matched._id;
  }
  const existing = findEnabled(options.name);
  if (existing) return existing._id;
  if (categories.length >= MAX_CATEGORIES)
    throw new ConvexError(
      "This workspace has too many categories to safely apply bank import rules.",
    );
  let groupId = groups.find((g) => g.kind === options.kind)?._id;
  if (!groupId) {
    if (groups.length >= MAX_GROUPS)
      throw new ConvexError("This workspace has too many category groups.");
    const group = {
      userId,
      name:
        options.kind === "expense"
          ? "Expenses"
          : options.kind === "income"
            ? "Income"
            : "Transfers",
      kind: options.kind,
      order: groups.length,
    };
    groupId = await ctx.db.insert("groups", group);
    groups.push({ ...group, _id: groupId });
  }
  const category = {
    userId,
    groupId,
    name: options.name,
    emoji: options.kind === "transfer" ? "↔" : "•",
    order: categories.length,
    enabled: true,
  };
  const categoryId = await ctx.db.insert("categories", category);
  categories.push({ ...category, _id: categoryId });
  return categoryId;
}

/** Clears a removed bridge connection's ID from its saved holdings and securities. */
export async function releaseConnectionInvestments(
  ctx: MutationCtx,
  userId: Id<"users">,
  connectionId: Id<"simplefinConnections">,
  accountIds: Id<"accounts">[],
) {
  for (const accountId of accountIds) {
    const holdings = await ctx.db
      .query("investmentHoldings")
      .withIndex("by_userId_and_accountId", (q) =>
        q.eq("userId", userId).eq("accountId", accountId),
      )
      .filter((q) => q.eq(q.field("simplefinConnectionId"), connectionId))
      .take(1001);
    for (const holding of holdings)
      await ctx.db.patch(holding._id, { simplefinConnectionId: undefined });
  }
  const securities = await ctx.db
    .query("investmentSecurities")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .filter((q) => q.eq(q.field("simplefinConnectionId"), connectionId))
    .take(2001);
  for (const security of securities)
    await ctx.db.patch(security._id, { simplefinConnectionId: undefined });
}
