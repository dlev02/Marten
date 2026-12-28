import type { Doc, Id } from "../_generated/dataModel";

const label = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/\s*\(\s*(?:\.{3}|…)?\s*[x*#•]*\d{2,}\s*\)$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const institutionKey = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const GENERIC_INSTITUTIONS = new Set(["", "manual", "imported", "cash"]);

function institutionsCompatible(existing: string, incoming?: string) {
  if (!incoming) return true;
  const a = institutionKey(existing);
  const b = institutionKey(incoming);
  if (GENERIC_INSTITUTIONS.has(a) || GENERIC_INSTITUTIONS.has(b)) return true;
  return a === b || a.includes(b) || b.includes(a);
}

function sameInstitution(existing: string, incoming: string) {
  const a = institutionKey(existing);
  const b = institutionKey(incoming);
  if (GENERIC_INSTITUTIONS.has(a) || GENERIC_INSTITUTIONS.has(b)) return false;
  return a === b || a.includes(b) || b.includes(a);
}

function uniquePair<T>(
  candidates: Doc<"accounts">[],
  incoming: T,
  incomingList: T[],
  matches: (account: Doc<"accounts">, bank: T) => boolean,
): Doc<"accounts"> | null {
  const matched = candidates.filter((a) => matches(a, incoming));
  if (matched.length !== 1) return null;
  const target = matched[0];
  return incomingList.filter((i) => matches(target, i)).length === 1
    ? target
    : null;
}

export type IncomingAccount = {
  accountId?: string;
  name: string;
  mask: string;
  kind: string;
  subtype?: string;
  currency: string;
  institution?: string;
};

/** Same label, last four digits, type and currency, unique in BOTH directions. Never pair by mask alone. */
export function importedAccountMatch(
  accounts: Doc<"accounts">[],
  incoming: IncomingAccount,
  incomingAccounts: IncomingAccount[],
  incomingInstitution?: string,
) {
  const matches = (account: Doc<"accounts">, bank: IncomingAccount) =>
    !!account.importName &&
    account.manual &&
    !account.closed &&
    !account.itemId &&
    !account.simplefinConnectionId &&
    account.kind === bank.kind &&
    account.currency === bank.currency &&
    /^\d{4}$/.test(account.mask) &&
    account.mask === bank.mask &&
    institutionsCompatible(
      account.institution,
      incomingInstitution ?? bank.institution,
    ) &&
    label(account.importName) !== "" &&
    label(account.importName) === label(bank.name);
  return uniquePair(accounts, incoming, incomingAccounts, matches);
}

/** The owner stopped or is merging this account, so matching must not claim it. */
const heldBack = (account: Doc<"accounts">) =>
  !!account.syncDetached || !!account.mergeState;

/**
 * Conservative, provider-safe account reconciliation for Plaid updates and
 * re-connections. Prevents duplicate accounts when:
 * 1. An institution rotates `account_id` during Plaid Update Mode (same Item).
 * 2. A user disconnects and re-adds the same institution (new Item).
 * 3. A previously imported spreadsheet manual account is connected.
 *
 * Every tier enforces a unique 1-to-1 match in BOTH directions so ambiguous
 * accounts are never silently merged.
 */
export function reconcilePlaidAccount(params: {
  ownedAccounts: Doc<"accounts">[];
  incoming: IncomingAccount;
  incomingAccounts: IncomingAccount[];
  itemId: Id<"plaidItems">;
  institutionId: string;
  institution: string;
  disconnectedItemIds: Set<string>;
  disconnectedItemInstitutionIds: Map<string, string>;
  disconnectedBridgeIds: Set<string>;
  claimedAccountIds: Set<string>;
}): { account: Doc<"accounts">; reason: "rotated" | "reconnected" | "imported" } | null {
  const {
    ownedAccounts,
    incoming,
    incomingAccounts,
    itemId,
    institutionId,
    institution,
    disconnectedItemIds,
    disconnectedItemInstitutionIds,
    disconnectedBridgeIds,
    claimedAccountIds,
  } = params;
  const incomingIds = new Set(
    incomingAccounts
      .map((a) => a.accountId)
      .filter((id): id is string => !!id),
  );
  const available = ownedAccounts.filter(
    (a) => !a.closed && !heldBack(a) && !claimedAccountIds.has(a._id),
  );

  // Tier 1: Same Plaid Item rotated account_id (e.g. Chase/Amex/Schwab OAuth
  // re-consent). Only consider accounts on THIS Item whose old plaidAccountId
  // is no longer present in the incoming payload.
  const sameItemOrphans = available.filter(
    (a) =>
      a.itemId === itemId &&
      (!a.plaidAccountId || !incomingIds.has(a.plaidAccountId)),
  );
  if (sameItemOrphans.length) {
    // 1a: Exact 4-digit mask + kind + currency + name
    const byMaskAndName = uniquePair(
      sameItemOrphans,
      incoming,
      incomingAccounts,
      (a, b) =>
        a.kind === b.kind &&
        a.currency === b.currency &&
        /^\d{4}$/.test(a.mask) &&
        a.mask === b.mask &&
        label(a.name) === label(b.name),
    );
    if (byMaskAndName) return { account: byMaskAndName, reason: "rotated" };
    // 1b: Exact 4-digit mask + kind + currency (handles renamed accounts)
    const byMask = uniquePair(
      sameItemOrphans,
      incoming,
      incomingAccounts,
      (a, b) =>
        a.kind === b.kind &&
        a.currency === b.currency &&
        /^\d{4}$/.test(a.mask) &&
        a.mask === b.mask,
    );
    if (byMask) return { account: byMask, reason: "rotated" };
    // 1c: Exact normalized name + kind + subtype + currency (when bank omits mask)
    const byName = uniquePair(
      sameItemOrphans,
      incoming,
      incomingAccounts,
      (a, b) =>
        a.kind === b.kind &&
        a.currency === b.currency &&
        (!b.subtype || a.subtype === b.subtype) &&
        label(a.name) !== "" &&
        label(a.name) === label(b.name),
    );
    if (byName) return { account: byName, reason: "rotated" };
  }

  // Tier 2: Re-adding a previously connected bank (disconnected Plaid Item,
  // removed/disconnected SimpleFIN/Lunch Flow, or manual account at the same bank).
  const unconnected = available.filter(
    (a) =>
      (!a.itemId || disconnectedItemIds.has(a.itemId)) &&
      (!a.simplefinConnectionId ||
        disconnectedBridgeIds.has(a.simplefinConnectionId)),
  );
  const sameBank = (a: Doc<"accounts">) =>
    (!!a.itemId &&
      disconnectedItemInstitutionIds.get(a.itemId) === institutionId) ||
    sameInstitution(a.institution, institution);
  const disconnectedMatches = unconnected.filter(sameBank);
  if (disconnectedMatches.length) {
    const byMaskAndName = uniquePair(
      disconnectedMatches,
      incoming,
      incomingAccounts,
      (a, b) =>
        a.kind === b.kind &&
        a.currency === b.currency &&
        /^\d{4}$/.test(a.mask) &&
        a.mask === b.mask &&
        label(a.name) === label(b.name),
    );
    if (byMaskAndName)
      return { account: byMaskAndName, reason: "reconnected" };
    const byMask = uniquePair(
      disconnectedMatches,
      incoming,
      incomingAccounts,
      (a, b) =>
        a.kind === b.kind &&
        a.currency === b.currency &&
        /^\d{4}$/.test(a.mask) &&
        a.mask === b.mask,
    );
    if (byMask) return { account: byMask, reason: "reconnected" };
    const byName = uniquePair(
      disconnectedMatches,
      incoming,
      incomingAccounts,
      (a, b) =>
        !a.mask &&
        !b.mask &&
        a.kind === b.kind &&
        a.currency === b.currency &&
        label(a.name) !== "" &&
        label(a.name) === label(b.name),
    );
    if (byName) return { account: byName, reason: "reconnected" };
  }

  // Tier 3: Imported spreadsheet manual account.
  const imported = importedAccountMatch(
    available,
    incoming,
    incomingAccounts,
    institution,
  );
  if (imported) return { account: imported, reason: "imported" };
  return null;
}

/**
 * Suggests an existing Marten account during SimpleFIN / Lunch Flow review
 * when an account's external ID rotated or the user is re-connecting/switching
 * providers. Unique 1-to-1 match only; never guesses when ambiguous.
 */
export function suggestExistingAccount(params: {
  ownedAccounts: Doc<"accounts">[];
  incoming: IncomingAccount;
  incomingAccounts: IncomingAccount[];
  connectionId?: Id<"simplefinConnections">;
  disconnectedItemIds: Set<string>;
  disconnectedBridgeIds: Set<string>;
}): Doc<"accounts"> | null {
  const {
    ownedAccounts,
    incoming,
    incomingAccounts,
    connectionId,
    disconnectedItemIds,
    disconnectedBridgeIds,
  } = params;
  const incomingIds = new Set(
    incomingAccounts
      .map((a) => a.accountId)
      .filter((id): id is string => !!id),
  );
  const eligible = ownedAccounts.filter(
    (a) =>
      !a.closed &&
      !heldBack(a) &&
      a.currency === "USD" &&
      (!a.itemId || disconnectedItemIds.has(a.itemId)) &&
      (!a.simplefinConnectionId ||
        disconnectedBridgeIds.has(a.simplefinConnectionId) ||
        (a.simplefinConnectionId === connectionId &&
          (!a.simplefinAccountId || !incomingIds.has(a.simplefinAccountId)))),
  );
  // Same bank + 4-digit mask + kind
  const byBankMask = uniquePair(
    eligible,
    incoming,
    incomingAccounts,
    (a, b) =>
      a.kind === b.kind &&
      a.currency === b.currency &&
      /^\d{4}$/.test(a.mask) &&
      a.mask === b.mask &&
      !!b.institution &&
      sameInstitution(a.institution, b.institution),
  );
  if (byBankMask) return byBankMask;
  // Same bank + normalized name + kind
  const byBankName = uniquePair(
    eligible,
    incoming,
    incomingAccounts,
    (a, b) =>
      a.kind === b.kind &&
      a.currency === b.currency &&
      !!b.institution &&
      sameInstitution(a.institution, b.institution) &&
      label(a.name) !== "" &&
      label(a.name) === label(b.name),
  );
  if (byBankName) return byBankName;
  // Imported spreadsheet account
  return importedAccountMatch(eligible, incoming, incomingAccounts);
}
