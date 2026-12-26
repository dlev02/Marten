import { ConvexError, type Infer } from "convex/values";
import { v } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { transactionFields } from "../validators";
import { owned, cents, date, text } from "./access";
import { TRANSACTION_LIMITS } from "./limits";
import type { AgentActor } from "./agentActor";
import { matchesRule, normalize, validateSplits } from "./finance";

export type TransactionFields = Infer<ReturnType<typeof transactionValidator>>;
function transactionValidator() {
  return v.object(transactionFields);
}
export type UserRead = QueryCtx & { userId: Id<"users"> };
/** `agent` is set when an AI connection makes the change. */
export type UserWrite = MutationCtx & {
  userId: Id<"users">;
  agent?: AgentActor;
};
const FIELD_LABELS: Record<string, string> = {
  categoryId: "category",
  merchantId: "merchant",
  tagIds: "tags",
  notes: "notes",
  hidden: "visibility",
  reviewed: "review status",
  splits: "splits",
  amountCents: "amount",
  date: "date",
  accountId: "account",
  pending: "pending status",
  originalName: "statement name",
};
/** "Changed category and review status" from the patched field names. */
export function describeTransactionChange(fields: string[]) {
  // Label order is fixed so the same change always reads the same way.
  const order = Object.keys(FIELD_LABELS);
  const rank = (field: string) =>
    order.includes(field) ? order.indexOf(field) : order.length;
  const labels = [
    ...new Set(
      [...fields]
        .sort((a, b) => rank(a) - rank(b))
        .map((field) => FIELD_LABELS[field] ?? field),
    ),
  ];
  if (!labels.length) return "Changed details";
  const list =
    labels.length === 1
      ? labels[0]
      : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
  return `Changed ${list}`;
}
export type RuleContext = {
  rules: Doc<"rules">[];
  merchantNames: Map<Id<"merchants">, string>;
};
/**
 * Call-local cache of owned references and merchant names verified during one
 * mutation for one owner so validation, rule evaluation, and search indexing do not
 * re-read the same account, merchant, category, or tags.
 */
export type VerifiedRefs = {
  verifiedIds: Set<string>;
  merchantNames: Map<Id<"merchants">, string>;
};
export function createVerifiedRefs(): VerifiedRefs {
  return { verifiedIds: new Set(), merchantNames: new Map() };
}
/** Only for merchants already read or created under this mutation's owner. */
export function rememberOwnedMerchant(
  verified: VerifiedRefs,
  merchant: Pick<Doc<"merchants">, "_id" | "name">,
) {
  verified.verifiedIds.add(merchant._id);
  verified.merchantNames.set(merchant._id, merchant.name);
}
export async function loadRuleContext(ctx: UserRead): Promise<RuleContext> {
  const rules = await ctx.db
    .query("rules")
    .withIndex("by_userId_and_order", (q) => q.eq("userId", ctx.userId))
    .take(201);
  if (rules.length > 200)
    throw new ConvexError("This workspace has too many rules.");
  return { rules, merchantNames: new Map() };
}
export function ruleSplitsFit(
  amountCents: number,
  splits?: { amountCents: number }[],
) {
  return (
    !splits?.length ||
    splits.reduce((total, split) => total + split.amountCents, 0) ===
      amountCents
  );
}
export async function validateTransaction(
  ctx: UserRead,
  fields: TransactionFields,
  verified?: VerifiedRefs,
) {
  cents(fields.amountCents);
  date(fields.date);
  text(fields.originalName, 500);
  if (fields.notes.length > TRANSACTION_LIMITS.notes)
    throw new ConvexError(
      `Notes can be at most ${TRANSACTION_LIMITS.notes.toLocaleString("en-US")} characters.`,
    );
  if (fields.tagIds.length > TRANSACTION_LIMITS.tags)
    throw new ConvexError(
      `A transaction can have at most ${TRANSACTION_LIMITS.tags} tags.`,
    );
  validateSplits(fields.amountCents, fields.splits);
  const checks: Promise<unknown>[] = [];
  if (!verified?.verifiedIds.has(fields.merchantId)) {
    checks.push(
      owned(ctx, fields.merchantId).then((merchant) => {
        verified?.verifiedIds.add(fields.merchantId);
        verified?.merchantNames.set(fields.merchantId, merchant.name);
      }),
    );
  }
  const refIds = new Set<Id<"accounts"> | Id<"categories"> | Id<"tags">>([
    fields.accountId,
    fields.categoryId,
    ...fields.tagIds,
    ...fields.splits.map((s) => s.categoryId),
  ]);
  for (const id of refIds) {
    if (verified?.verifiedIds.has(id)) continue;
    checks.push(
      owned(ctx, id).then(() => {
        verified?.verifiedIds.add(id);
      }),
    );
  }
  await Promise.all(checks);
}
export async function refreshSearch(
  ctx: UserRead,
  tx: TransactionFields,
  verified?: VerifiedRefs,
) {
  let merchantName = verified?.merchantNames.get(tx.merchantId);
  if (merchantName === undefined) {
    merchantName = (await owned(ctx, tx.merchantId)).name;
    verified?.verifiedIds.add(tx.merchantId);
    verified?.merchantNames.set(tx.merchantId, merchantName);
  }
  return normalize(`${merchantName} ${tx.originalName} ${tx.notes}`).slice(
    0,
    12000,
  );
}
export type MerchantCountDeltas = Map<Id<"merchants">, number>;

export async function changeMerchantCount(
  ctx: MutationCtx,
  oldId: Id<"merchants"> | null,
  newId: Id<"merchants"> | null,
  deltas?: MerchantCountDeltas,
) {
  if (oldId === newId) return;
  const counts = deltas ?? new Map<Id<"merchants">, number>();
  if (oldId) counts.set(oldId, (counts.get(oldId) ?? 0) - 1);
  if (newId) counts.set(newId, (counts.get(newId) ?? 0) + 1);
  if (!deltas) await flushMerchantCountDeltas(ctx, counts);
}

export async function flushMerchantCountDeltas(
  ctx: MutationCtx,
  deltas: MerchantCountDeltas,
) {
  for (const [id, delta] of deltas) {
    if (delta === 0) continue;
    const merchant = await ctx.db.get(id);
    if (merchant)
      await ctx.db.patch(id, {
        transactionCount: Math.max(0, merchant.transactionCount + delta),
      });
  }
  deltas.clear();
}
export async function applyRules(
  ctx: UserRead,
  fields: TransactionFields,
  editedFields: string[] = [],
  ruleContext?: RuleContext,
  verified?: VerifiedRefs,
): Promise<TransactionFields> {
  const context = ruleContext ?? (await loadRuleContext(ctx));
  const refs = verified ?? createVerifiedRefs();
  let result = { ...fields };
  for (const rule of context.rules) {
    if (!rule.enabled) continue;
    let merchantName =
      refs.merchantNames.get(result.merchantId) ??
      context.merchantNames.get(result.merchantId);
    if (merchantName === undefined) {
      merchantName = (await owned(ctx, result.merchantId)).name;
      refs.verifiedIds.add(result.merchantId);
      refs.merchantNames.set(result.merchantId, merchantName);
      context.merchantNames.set(result.merchantId, merchantName);
    } else if (!context.merchantNames.has(result.merchantId)) {
      context.merchantNames.set(result.merchantId, merchantName);
    }
    if (
      !matchesRule(rule, result, merchantName) ||
      !ruleSplitsFit(result.amountCents, rule.actions.splits)
    )
      continue;
    const allowed = Object.fromEntries(
      Object.entries(rule.actions).filter(
        ([key]) => !editedFields.includes(key),
      ),
    );
    result = { ...result, ...allowed };
    // A fixed split rule only applies to transactions with the same total.
    if (
      result.splits.length &&
      result.splits.reduce((n, s) => n + s.amountCents, 0) !==
        result.amountCents
    )
      result.splits = fields.splits;
  }
  await validateTransaction(ctx, result, refs);
  return result;
}
export type InsertTransactionExtra = {
  importJobId?: Id<"importJobs">;
  importMatchDisabled?: boolean;
};

export async function insertTransaction(
  ctx: UserWrite,
  fields: TransactionFields,
  source: "manual" | "csv" | "sample",
  importKey?: string,
  ruleContext?: RuleContext,
  editedFields: string[] = [],
  merchantDeltas?: MerchantCountDeltas,
  verified = createVerifiedRefs(),
  extra?: InsertTransactionExtra,
) {
  await validateTransaction(ctx, fields, verified);
  const applied = await applyRules(
    ctx,
    fields,
    editedFields,
    ruleContext,
    verified,
  );
  const id = await ctx.db.insert("transactions", {
    referenceCommit: ctx.db.vars.commitTs,
    ...applied,
    userId: ctx.userId,
    source,
    updatedAt: Date.now(),
    editedFields,
    searchText: await refreshSearch(ctx, applied, verified),
    ...(importKey ? { importKey } : {}),
    ...(extra?.importJobId ? { importJobId: extra.importJobId } : {}),
    ...(extra?.importMatchDisabled ? { importMatchDisabled: true } : {}),
  });
  await changeMerchantCount(ctx, null, applied.merchantId, merchantDeltas);
  return id;
}
/** How far apart a bank's posted date and a spreadsheet's date may be for the same purchase. */
export const MATCH_WINDOW_DAYS = 3;
export function shiftDate(date: string, days: number) {
  return new Date(Date.parse(date + "T00:00:00Z") + days * 86400000)
    .toISOString()
    .slice(0, 10);
}

// Share the window within one incoming row. Later rows must see earlier writes.
export async function loadNearbyTransactions(
  ctx: UserRead,
  accountId: Id<"accounts">,
  date: string,
) {
  return ctx.db
    .query("transactions")
    .withIndex("by_userId_and_accountId_and_date", (q) =>
      q
        .eq("userId", ctx.userId)
        .eq("accountId", accountId)
        .gte("date", shiftDate(date, -MATCH_WINDOW_DAYS))
        .lte("date", shiftDate(date, MATCH_WINDOW_DAYS)),
    )
    .take(500);
}

/**
 * Finds the transaction on one account that most plausibly is the same
 * purchase as an incoming row: identical amount, dated within the match
 * window, nearest date first, then a matching statement description. The
 * caller's `accept` filter keeps provider rows and spreadsheet rows from
 * pairing with their own kind, so a bank sync can adopt a spreadsheet row and
 * a spreadsheet import can enrich a synced row without creating a duplicate.
 */
export async function findMatchingTransaction(
  ctx: UserRead,
  target: {
    accountId: Id<"accounts">;
    date: string;
    amountCents: number;
    originalName?: string;
  },
  accept: (transaction: Doc<"transactions">) => boolean,
  nearby?: Doc<"transactions">[],
) {
  nearby ??= await loadNearbyTransactions(ctx, target.accountId, target.date);
  const wanted = normalize(target.originalName ?? "");
  let best: { row: Doc<"transactions">; score: number } | null = null;
  let tied = false;
  // A truncated candidate set cannot establish a unique match.
  if (nearby.length === 500) return null;
  for (const row of nearby) {
    if (
      row.importMatchDisabled ||
      row.amountCents !== target.amountCents ||
      !accept(row)
    )
      continue;
    const distance = Math.abs(
      (Date.parse(row.date) - Date.parse(target.date)) / 86400000,
    );
    const score =
      distance * 2 + (wanted && normalize(row.originalName) === wanted ? 0 : 1);
    if (!best || score < best.score) {
      best = { row, score };
      tied = false;
    } else if (score === best.score) tied = true;
  }
  return tied ? null : (best?.row ?? null);
}
/** Adds new tag ids to a transaction's list without repeating any. */
export function unionTags(current: Id<"tags">[], added: Id<"tags">[]) {
  return [...current, ...added.filter((id) => !current.includes(id))];
}

/**
 * A replay can deliver two similar purchases days apart, both already saved.
 * Returns, for a batch, the bank IDs elsewhere in the same sync that duplicate
 * matching could confuse with it, so one purchase never takes over another's row.
 */
export function replayTwins<T extends { date: string; amountCents: number }>(
  all: T[],
  idOf: (row: T) => string,
  accountOf: (row: T) => string,
) {
  const key = (row: T) => `${accountOf(row)}|${row.amountCents}`;
  const groups = new Map<string, T[]>();
  for (const row of all) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return (batch: T[]) => [
    ...new Set(
      batch.flatMap((row) => {
        const from = shiftDate(row.date, -MATCH_WINDOW_DAYS),
          to = shiftDate(row.date, MATCH_WINDOW_DAYS);
        return (groups.get(key(row)) ?? [])
          .filter((other) => other !== row && other.date >= from && other.date <= to)
          .map(idOf);
      }),
    ),
  ];
}
/**
 * Whether a saved row may adopt an incoming bank purchase. On a reconciled
 * account that is any earlier row; otherwise only history merged in from a
 * retired copy, on the same day, since that copy was this same account.
 */
export function canAdoptBankRow(
  row: Doc<"transactions">,
  incoming: { date: string; source: Doc<"transactions">["source"] },
  reconciledAt: number | undefined,
) {
  if (row.pending) return false;
  if (
    row.mergeSourceId &&
    row.source !== "manual" &&
    row.source !== "csv" &&
    !row.plaidTransactionId &&
    !row.simplefinTransactionId &&
    row.date === incoming.date
  )
    return true;
  return (
    reconciledAt !== undefined &&
    (row.source !== incoming.source || row.updatedAt < reconciledAt)
  );
}

function descriptorTokens(value: string) {
  return normalize(value)
    .split(" ")
    .filter((token) => token.length >= 2);
}

/**
 * Returns true when two bank/statement descriptions strongly refer to the same
 * merchant/purchase (exact normalized match, containment of a 4+ char core,
 * or shared leading/distinctive tokens). Used only for reconnect/merge
 * deduplication so two unrelated same-price purchases never collapse together.
 */
export function descriptionsMatch(a: string, b: string): boolean {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na)))
    return true;
  const ta = descriptorTokens(a);
  const tb = new Set(descriptorTokens(b));
  if (!ta.length || !tb.size) return false;
  const shared = ta.filter((token) => tb.has(token));
  if (!shared.length) return false;
  // Require strong overlap: either the first meaningful word matches or at least
  // half of the shorter description's tokens match.
  return (
    shared[0] === ta[0] &&
    shared.length >= Math.min(2, Math.min(ta.length, tb.size))
  );
}

/**
 * Stricter 1-to-1 bank-duplicate matcher used ONLY during account reconnect
 * overlap and duplicate-account merges. Requires exact signed amount, date
 * within MATCH_WINDOW_DAYS, AND matching description or merchant name.
 * Rejects ambiguous ties so two identical same-day coffees both survive.
 */
export async function findBankDuplicateTransaction(
  ctx: UserRead,
  target: {
    accountId: Id<"accounts">;
    date: string;
    amountCents: number;
    originalName: string;
    merchantName?: string;
  },
  accept: (transaction: Doc<"transactions">) => boolean,
  nearby?: Doc<"transactions">[],
) {
  nearby ??= await loadNearbyTransactions(ctx, target.accountId, target.date);
  if (nearby.length === 500) return null;
  const wantedDesc = normalize(target.originalName);
  const wantedMerchant = normalize(target.merchantName ?? "");
  let best: { row: Doc<"transactions">; score: number } | null = null;
  let tied = false;
  for (const row of nearby) {
    if (
      row.importMatchDisabled ||
      row.removedFromBank ||
      row.amountCents !== target.amountCents ||
      !accept(row)
    )
      continue;
    const rowDesc = normalize(row.originalName);
    const exactDesc = !!wantedDesc && rowDesc === wantedDesc;
    const strongDesc =
      exactDesc ||
      descriptionsMatch(target.originalName, row.originalName) ||
      (!!wantedMerchant &&
        (descriptionsMatch(wantedMerchant, row.originalName) ||
          row.searchText.includes(wantedMerchant)));
    if (!strongDesc) continue;
    const distance = Math.abs(
      (Date.parse(row.date) - Date.parse(target.date)) / 86400000,
    );
    // Exact description + exact date wins cleanly; exact date ties remain ambiguous.
    const score = distance * 4 + (exactDesc ? 0 : 1);
    if (!best || score < best.score) {
      best = { row, score };
      tied = false;
    } else if (score === best.score) tied = true;
  }
  return tied ? null : (best?.row ?? null);
}
