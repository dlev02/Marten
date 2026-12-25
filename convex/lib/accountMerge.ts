import type { Doc, Id } from "../_generated/dataModel";
import { accountConnections, isSyncing } from "./accountSync";
import {
  findBankDuplicateTransaction,
  findMatchingTransaction,
  MATCH_WINDOW_DAYS,
  type UserRead,
} from "./transactions";

type Account = Doc<"accounts">;
type Transaction = Doc<"transactions">;

/** Two live copies the bank reports separately through one connection. */
function sharesConnection(a: Account, b: Account) {
  return (
    (!!a.itemId &&
      a.itemId === b.itemId &&
      !!a.plaidAccountId &&
      !!b.plaidAccountId &&
      a.plaidAccountId !== b.plaidAccountId) ||
    (!!a.simplefinConnectionId &&
      a.simplefinConnectionId === b.simplefinConnectionId &&
      !!a.simplefinAccountId &&
      !!b.simplefinAccountId &&
      a.simplefinAccountId !== b.simplefinAccountId)
  );
}
async function isActive(ctx: UserRead, account: Account) {
  if (account.manual) return false;
  const { item, bridge } = await accountConnections(ctx, account);
  return (
    (!!item && item.status !== "disconnected") ||
    (!!bridge && bridge.status !== "disconnected")
  );
}
export async function accountMergeEligibility(
  ctx: UserRead,
  source: Account,
  target: Account,
): Promise<{
  blockReason?: string;
  targetActive: boolean;
  bothActiveSameConnection: boolean;
}> {
  const [sourceActive, targetActive] = await Promise.all([
    isActive(ctx, source),
    isActive(ctx, target),
  ]);
  const bothActiveSameConnection =
    sourceActive && targetActive && sharesConnection(source, target);
  const blockReason = await (async () => {
    if (source._id === target._id)
      return "Choose a different account to merge into.";
    if (target.closed) return "Choose an open account to merge into.";
    if (source.kind !== target.kind || source.currency !== target.currency)
      return "Choose an account with the same account type and USD currency.";
    if (target.mergeState)
      return `Finish merging ${target.name} before merging another account into it.`;
    if (source.mergeState)
      // An interrupted merge already stopped the source; only finishing it helps.
      return source.mergeState.targetId === target._id
        ? undefined
        : `Finish the merge already started for ${source.name} first.`;
    const accounts = await ctx.db
      .query("accounts")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .take(201);
    // Deleting an account that another merge is moving into would strand it.
    const incoming = accounts.find(
      (row) => row.mergeState?.targetId === source._id,
    );
    if (incoming)
      return `Finish merging ${incoming.name} into ${source.name} first.`;
    if (sourceActive && !targetActive)
      return "Keep the connected account and merge the other one into it.";
    if (sourceActive && !bothActiveSameConnection)
      return "Stop syncing the older account first, then merge them.";
    if ((await isSyncing(ctx, source)) || (await isSyncing(ctx, target)))
      return "This bank is syncing. Wait for it to finish, then merge.";
    return undefined;
  })();
  return { blockReason, targetActive, bothActiveSameConnection };
}

/** Rules fixed for a whole merge, read back from the source once it has begun. */
export async function mergePlan(
  ctx: UserRead,
  source: Account,
  target: Account,
  targetActive: boolean,
) {
  if (source.mergeState) return source.mergeState;
  const targetHolding = await ctx.db
    .query("investmentHoldings")
    .withIndex("by_userId_and_accountId", (q) =>
      q.eq("userId", ctx.userId).eq("accountId", target._id),
    )
    .first();
  return {
    targetId: target._id,
    // A stopped copy's authorizations are as stale as a disconnected one's.
    dropPending: (!source.manual || !!source.syncDetached) && targetActive,
    targetHadHoldings: !!targetHolding,
    startedAt: Date.now(),
  };
}

/** Anything the owner added, which a merge must never delete. */
async function isAnnotated(ctx: UserRead, row: Transaction) {
  return (
    !!row.notes.trim() ||
    row.tagIds.length > 0 ||
    row.splits.length > 0 ||
    !!row.splitDraft?.length ||
    row.editedFields.length > 0 ||
    row.reviewed ||
    !!(await ctx.db
      .query("attachments")
      .withIndex("by_transactionId", (q) => q.eq("transactionId", row._id))
      .first())
  );
}
export async function isStalePending(
  ctx: UserRead,
  row: Transaction,
  dropPending: boolean,
) {
  return (
    dropPending &&
    row.pending &&
    ["plaid", "simplefin", "lunchflow"].includes(row.source) &&
    !(await isAnnotated(ctx, row))
  );
}

/**
 * The kept account's copy of a source row, or null when the row is unique.
 * Each kept row absorbs at most one source row: `claimed` covers this call and
 * `mergeSourceId` covers earlier batches, including rows this merge moved over.
 */
export async function findMergeMatch(
  ctx: UserRead,
  row: Transaction,
  sourceId: Id<"accounts">,
  targetId: Id<"accounts">,
  claimed: Set<string>,
): Promise<Transaction | null> {
  const free = (candidate: Transaction) =>
    candidate.mergeSourceId !== sourceId && !claimed.has(candidate._id);
  const externalId = row.simplefinTransactionId;
  if (externalId) {
    const exact = await ctx.db
      .query("transactions")
      .withIndex("by_accountId_and_simplefinTransactionId", (q) =>
        q.eq("accountId", targetId).eq("simplefinTransactionId", externalId),
      )
      .unique();
    if (
      exact &&
      free(exact) &&
      exact.source === row.source &&
      exact.amountCents === row.amountCents &&
      // A live purchase must not disappear into one the bank withdrew.
      (!exact.removedFromBank || !!row.removedFromBank) &&
      Math.abs(Date.parse(exact.date) - Date.parse(row.date)) <=
        MATCH_WINDOW_DAYS * 86400000
    )
      return exact;
  }
  if (row.importMatchDisabled) return null;
  const lookup = {
    accountId: targetId,
    date: row.date,
    amountCents: row.amountCents,
    originalName: row.originalName,
  };
  if (
    row.source === "csv" &&
    !row.plaidTransactionId &&
    !row.simplefinTransactionId
  )
    return await findMatchingTransaction(
      ctx,
      lookup,
      (candidate) =>
        free(candidate) &&
        candidate.source !== "csv" &&
        !candidate.importKey &&
        !candidate.removedFromBank,
    );
  if (row.removedFromBank) return null;
  return await findBankDuplicateTransaction(
    ctx,
    lookup,
    // Two copies of one authorization combine; a posted purchase never joins
    // a pending one, which the bank may still cancel.
    (candidate) => free(candidate) && (row.pending || !candidate.pending),
  );
}
