/// <reference types="vite/client" />
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { BankProvider } from "./lib/bankProviders";
import {
  importedAccountMatch,
  suggestExistingAccount,
} from "./lib/importedAccounts";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-09-12T12:00:00Z") });
  vi.stubEnv("CREDENTIALS_KEY", btoa("a".repeat(32)));
  vi.stubEnv("PLAID_CLIENT_ID", "fictional-client");
  vi.stubEnv("PLAID_SECRET", "fictional-secret");
  vi.stubEnv("PLAID_ENV", "sandbox");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function workspace() {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const [userId, otherId] = await t.run(async (ctx) => [
    await ctx.db.insert("users", { email: "owner@example.test" }),
    await ctx.db.insert("users", { email: "other@example.test" }),
  ]);
  const owner = t.withIdentity({ subject: userId }),
    other = t.withIdentity({ subject: otherId });
  await owner.mutation(api.workspace.initialize, { sample: false });
  await other.mutation(api.workspace.initialize, { sample: false });
  const accounts = () => t.run((ctx) => ctx.db.query("accounts").collect());
  const transactions = () =>
    t.run((ctx) => ctx.db.query("transactions").collect());
  const get = <T extends "accounts" | "plaidItems" | "simplefinConnections">(
    id: Id<T>,
  ) => t.run(async (ctx) => (await ctx.db.get(id)) as Doc<T>);
  const detach = async (accountId: Id<"accounts">) => {
    for (;;)
      if (
        (await owner.mutation(api.workspace.detachAccount, { accountId })).done
      )
        return;
  };
  const merge = async (sourceId: Id<"accounts">, targetId: Id<"accounts">) => {
    for (;;)
      if (
        (
          await owner.mutation(api.workspace.mergeAccounts, {
            sourceId,
            targetId,
          })
        ).done
      )
        return;
  };
  return {
    t,
    userId,
    owner,
    other,
    accounts,
    transactions,
    get,
    detach,
    merge,
  };
}

type Purchase = {
  id: string;
  account: string;
  date: string;
  amount: number;
  name: string;
  pending?: boolean;
};
/** One fictional bank with an old and a new copy of two accounts on one Item. */
async function plaidFixture(investments = false) {
  const base = await workspace();
  const itemId = await base.t.run((ctx) =>
    ctx.db.insert("plaidItems", {
      userId: base.userId,
      plaidItemId: "fictional-item",
      accessToken: "fictional-token",
      institutionId: "fictional-bank",
      institution: "Fictional Bank",
      products: [investments ? "investments" : "transactions"],
      environment: "sandbox",
      status: "connected",
      syncVersion: 0,
    }),
  );
  const remote = {
    accounts: ["old-a", "old-b", "new-a", "new-b"],
    purchases: [] as Purchase[],
    removed: [] as string[],
    holdings: [] as { account: string; security: string }[],
    events: [] as { id: string; account: string; date: string }[],
  };
  const security = (id: string) => ({
    security_id: id,
    name: `Fund ${id}`,
    ticker_symbol: null,
    type: "etf",
    iso_currency_code: "USD",
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const products = [investments ? "investments" : "transactions"];
      if (url.endsWith("/accounts/get"))
        return Response.json({
          accounts: remote.accounts.map((id) => ({
            account_id: id,
            name: id.endsWith("a") ? "Checking" : "Savings",
            official_name: null,
            mask: id.endsWith("a") ? "1111" : "2222",
            type: investments ? "investment" : "depository",
            subtype: investments ? "brokerage" : "checking",
            balances: {
              current: 100,
              available: 100,
              limit: null,
              iso_currency_code: "USD",
            },
          })),
          item: { products, consented_products: [] },
        });
      if (url.endsWith("/transactions/sync"))
        return Response.json({
          added: remote.purchases.map((row) => ({
            transaction_id: row.id,
            pending_transaction_id: null,
            account_id: row.account,
            date: row.date,
            amount: row.amount,
            name: row.name,
            merchant_name: row.name,
            pending: !!row.pending,
            iso_currency_code: "USD",
            personal_finance_category: null,
          })),
          modified: [],
          removed: remote.removed.map((transaction_id) => ({ transaction_id })),
          has_more: false,
          next_cursor: "cursor",
        });
      if (url.endsWith("/investments/holdings/get"))
        return Response.json({
          holdings: remote.holdings.map((row) => ({
            account_id: row.account,
            security_id: row.security,
            quantity: 1,
            institution_value: 10,
            cost_basis: null,
            institution_price: 10,
            iso_currency_code: "USD",
          })),
          securities: [
            ...new Set(remote.holdings.map((row) => row.security)),
          ].map(security),
        });
      if (url.endsWith("/investments/transactions/get"))
        return Response.json({
          total_investment_transactions: remote.events.length,
          investment_transactions: remote.events.map((row) => ({
            investment_transaction_id: row.id,
            account_id: row.account,
            security_id: null,
            date: row.date,
            name: "Dividend",
            type: "cash",
            subtype: "dividend",
            amount: -5,
            fees: null,
            quantity: null,
            price: null,
            iso_currency_code: "USD",
          })),
          securities: [],
        });
      return Response.json({ institution: {} });
    }),
  );
  /** Replays the whole feed, as Plaid does after a reset cursor. */
  const sync = async () => {
    vi.advanceTimersByTime(1000);
    await base.t.run((ctx) => ctx.db.patch(itemId, { cursor: undefined }));
    await base.t.action(internal.plaid.syncItem, { itemId });
    const item = await base.get(itemId);
    expect(item.error).toBeUndefined();
    expect(item.status).toBe("connected");
  };
  await sync();
  const byPlaidId = Object.fromEntries(
    (await base.accounts()).map((row) => [row.plaidAccountId!, row._id]),
  );
  expect(Object.keys(byPlaidId)).toHaveLength(4);
  return { ...base, itemId, remote, sync, ids: byPlaidId };
}
const purchase = (
  id: string,
  account: string,
  date: string,
  amount: number,
  name = `Shop ${amount}`,
  pending = false,
): Purchase => ({ id, account, date, amount, name, pending });

describe("one Plaid Item with old and new copies of the same accounts", () => {
  test("stopping one account after a sync lease expires keeps the bank warning", async () => {
    const { t, itemId, ids, detach, owner } = await plaidFixture();
    await t.mutation(internal.plaidInternal.webhook, {
      plaidItemId: "fictional-item",
      code: "PENDING_EXPIRATION",
    });
    const lease = await t.mutation(internal.plaidInternal.acquire, { itemId });
    if (!lease?.syncLease) throw new Error("Expected sync lease");
    vi.setSystemTime(lease.syncLease + 1);
    await detach(ids["old-a"]);
    expect((await owner.query(api.plaid.status, {})).items[0]).toMatchObject({
      status: "error",
      attention: "reconnect",
      error: expect.stringMatching(/Reconnect/),
    });
  });

  test("stop one copy, merge the other, and no replay brings either back or loses history", async () => {
    const f = await plaidFixture();
    const { owner, ids, remote, itemId, t } = f;
    remote.purchases = [
      // 45 rows only the old copy has, so the merge needs a second batch.
      ...Array.from({ length: 45 }, (_, i) =>
        purchase(`old-${i}`, "old-a", "2026-07-01", 100 + i),
      ),
      purchase("old-both", "old-a", "2026-09-05", 18.5, "Music Service"),
      purchase("new-both", "new-a", "2026-09-05", 18.5, "Music Service"),
      // Two real purchases three days apart: neither may absorb the other.
      purchase("new-coffee-1", "new-a", "2026-09-01", 5, "Corner Coffee"),
      purchase("new-coffee-2", "new-a", "2026-09-04", 5, "Corner Coffee"),
      purchase("old-hold", "old-a", "2026-09-11", 25, "Fuel Hold", true),
      purchase("old-receipt", "old-a", "2026-09-11", 60, "Dinner Hold", true),
      purchase("old-savings", "old-b", "2026-09-02", 75, "Savings Fee"),
    ];
    await f.sync();
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("transactions").collect()).find(
        (row) => row.plaidTransactionId === "old-receipt",
      )!;
      await ctx.db.insert("attachments", {
        userId: f.userId,
        transactionId: row._id,
        storageId: await ctx.storage.store(new Blob(["receipt"])),
        name: "receipt.txt",
        contentType: "text/plain",
        size: 7,
      });
    });

    // A running sync blocks both actions; one whose lease expired does not.
    await t.run((ctx) =>
      ctx.db.patch(itemId, { syncLease: Date.now() + 60_000 }),
    );
    await expect(f.detach(ids["old-b"])).rejects.toThrow("is syncing");
    await expect(f.merge(ids["old-a"], ids["new-a"])).rejects.toThrow(
      "is syncing",
    );
    await t.run((ctx) => ctx.db.patch(itemId, { syncLease: Date.now() - 1 }));

    const before = (await f.get(itemId)).syncVersion ?? 0;
    await f.detach(ids["old-b"]);
    expect((await f.get(itemId)).syncVersion).toBe(before + 1);
    expect(await f.get(ids["old-b"])).toMatchObject({
      manual: true,
      syncDetached: true,
      detachedItemId: itemId,
      balanceCents: 10000,
    });

    const pair = { sourceId: ids["old-a"], targetId: ids["new-a"] };
    expect(
      await owner.query(api.workspace.previewAccountMerge, pair),
    ).toMatchObject({
      eligible: true,
      bothActiveSameConnection: true,
      transactionsToMove: 46,
      duplicateTransactions: 1,
      pendingDropped: 1,
    });
    // Interrupted after the first batch: the bank syncs before it is finished.
    expect((await owner.mutation(api.workspace.mergeAccounts, pair)).done).toBe(
      false,
    );
    await f.sync();
    expect(await f.accounts()).toHaveLength(4);
    await expect(
      owner.mutation(api.workspace.mergeAccounts, {
        ...pair,
        targetId: ids["new-b"],
      }),
    ).rejects.toThrow("Finish the merge already started");
    await expect(f.detach(ids["old-a"])).rejects.toThrow("Finish merging");
    await f.merge(ids["old-a"], ids["new-a"]);

    const summary = async () =>
      (await f.transactions())
        .map((row) => [row.accountId, row.date, row.amountCents, row.pending])
        .sort()
        .map(String);
    const merged = await summary();
    // 45 unique + shared + 2 coffees + annotated hold + stopped account's row.
    expect(merged).toHaveLength(50);
    const [receipt] = await t.run((ctx) =>
      ctx.db.query("attachments").collect(),
    );
    expect(
      await t.run((ctx) => ctx.db.get(receipt.transactionId)),
    ).toMatchObject({ accountId: ids["new-a"], amountCents: 6000 });

    remote.removed = ["old-0", "old-both", "old-savings"];
    for (const order of [
      ["old-a", "old-b", "new-a", "new-b"],
      ["new-b", "new-a", "old-b", "old-a"],
      ["old-a", "old-b"],
    ]) {
      remote.accounts = order;
      await f.sync();
      expect(await f.accounts()).toHaveLength(3);
      expect(await summary()).toEqual(merged);
      expect((await f.get(ids["new-a"])).presentInLastSync).toBe(
        order.includes("new-a"),
      );
      expect((await f.transactions()).some((row) => row.removedFromBank)).toBe(
        false,
      );
    }

    // The bank's own identifiers stay on the server.
    const visible = JSON.stringify([
      await owner.query(api.workspace.institutionsSlice, {}),
      (await owner.query(api.workspace.metadata, {})).institutions,
      await owner.query(api.plaid.status, {}),
    ]);
    expect(visible).not.toContain("excludedAccounts");
    expect(visible).not.toContain("old-a");

    // Another person can do none of this.
    for (const attempt of [
      f.other.mutation(api.workspace.detachAccount, {
        accountId: ids["new-a"],
      }),
      f.other.mutation(api.plaid.resumeAccount, { accountId: ids["old-b"] }),
      f.other.query(api.workspace.previewAccountMerge, {
        sourceId: ids["old-b"],
        targetId: ids["new-b"],
      }),
      f.other.mutation(api.workspace.mergeAccounts, {
        sourceId: ids["old-b"],
        targetId: ids["new-b"],
      }),
    ])
      await expect(attempt).rejects.toThrow();

    // Resuming replays what the bank posted while the account was stopped.
    remote.removed = [];
    remote.accounts = ["old-a", "old-b", "new-a", "new-b"];
    // The new fee looks like the saved one and is listed first; it must not
    // take over that row, which may carry the owner's notes.
    remote.purchases.unshift(
      purchase("old-late", "old-b", "2026-09-04", 75, "Savings Fee"),
    );
    const savedFee = async () =>
      (await f.transactions()).find(
        (row) => row.plaidTransactionId === "old-savings",
      )?._id;
    const feeId = await savedFee();
    expect(feeId).toBeDefined();
    await owner.mutation(api.plaid.resumeAccount, { accountId: ids["old-b"] });
    expect((await f.get(itemId)).cursor).toBeUndefined();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await f.get(ids["old-b"])).toMatchObject({
      manual: false,
      itemId,
      plaidAccountId: "old-b",
      presentInLastSync: true,
    });
    expect(await summary()).toHaveLength(merged.length + 1);
    expect(await savedFee()).toBe(feeId);
    expect(
      (await f.get(itemId)).excludedAccounts?.map((row) => row.plaidAccountId),
    ).toEqual(["old-a"]);

    await f.detach(ids["old-b"]);
    await f.detach(ids["new-b"]);
    await expect(f.detach(ids["new-a"])).rejects.toThrow(
      "last syncing account",
    );
  });

  test("an old ID Plaid still lists beside its replacement never becomes an account in either order", async () => {
    const f = await plaidFixture();
    await f.t.run(async (ctx) => {
      await ctx.db.delete(f.ids["old-a"]);
      await ctx.db.patch(f.ids["new-a"], {
        previousPlaidAccountIds: ["old-a"],
      });
    });
    f.remote.purchases = [
      purchase("old-1", "old-a", "2026-09-05", 9),
      purchase("new-1", "new-a", "2026-09-05", 9),
    ];
    for (const order of [
      ["old-a", "new-a", "old-b", "new-b"],
      ["new-b", "old-b", "new-a", "old-a"],
    ]) {
      f.remote.accounts = order;
      await f.sync();
      expect(await f.accounts()).toHaveLength(3);
      expect((await f.get(f.ids["new-a"])).plaidAccountId).toBe("new-a");
      expect(await f.transactions()).toHaveLength(1);
    }
    // The bank dropping the new ID and returning the old one still finds it.
    f.remote.accounts = ["old-a", "old-b", "new-b"];
    f.remote.purchases = [];
    await f.sync();
    expect(await f.get(f.ids["new-a"])).toMatchObject({
      plaidAccountId: "old-a",
      presentInLastSync: true,
    });
    expect(await f.accounts()).toHaveLength(3);
  });

  test("investments survive a sibling's sync, move whole into an empty account, and are not doubled by replay", async () => {
    const f = await plaidFixture(true);
    const { ids, remote, t, owner } = f;
    const positions = (account: string, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        account,
        security: `fund-${i}`,
      }));
    remote.holdings = [...positions("old-a", 130), ...positions("old-b", 120)];
    remote.events = [
      // Two identical dividends on one day are both real.
      { id: "old-e1", account: "old-a", date: "2026-08-01" },
      { id: "old-e2", account: "old-a", date: "2026-08-01" },
      { id: "new-e1", account: "new-a", date: "2026-08-01" },
      { id: "old-s1", account: "old-b", date: "2026-08-03" },
    ];
    await f.sync();
    const counts = async (accountId: Id<"accounts">) =>
      await t.run(async (ctx) => [
        (await ctx.db.query("investmentHoldings").collect()).filter(
          (row) => row.accountId === accountId,
        ).length,
        (await ctx.db.query("investmentTransactions").collect()).filter(
          (row) => row.accountId === accountId && !row.removed,
        ).length,
      ]);
    expect(await counts(ids["old-a"])).toEqual([130, 2]);

    // Interrupted while unlinking: a sibling's sync must not clear the rest.
    expect(
      (
        await owner.mutation(api.workspace.detachAccount, {
          accountId: ids["old-b"],
        })
      ).done,
    ).toBe(false);
    await f.sync();
    expect(await counts(ids["old-b"])).toEqual([120, 1]);
    await f.detach(ids["old-b"]);
    await f.sync();
    expect(await counts(ids["old-b"])).toEqual([120, 1]);

    await f.merge(ids["old-a"], ids["new-a"]);
    expect(await counts(ids["new-a"])).toEqual([130, 2]);
    await f.sync();
    expect(await counts(ids["new-a"])).toEqual([130, 2]);
    // The kept account's own snapshot and late activity replace the stand-ins.
    remote.holdings.push(...positions("new-a", 3));
    remote.events.push({ id: "new-e2", account: "new-a", date: "2026-08-01" });
    await f.sync();
    expect(await counts(ids["new-a"])).toEqual([3, 2]);

    await owner.mutation(api.plaid.resumeAccount, { accountId: ids["old-b"] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await counts(ids["old-b"])).toEqual([120, 1]);
  });
});

/** Two accounts through one bridge, served in either provider's own format. */
async function bridgeFixture(provider: BankProvider) {
  const base = await workspace();
  const secret =
    provider === "simplefin"
      ? "https://fixture-user:fixture-secret@bridge.simplefin.org/simplefin"
      : "fictional-api-key";
  const connectionId = await base.t.run((ctx) =>
    ctx.db.insert("simplefinConnections", {
      userId: base.userId,
      provider,
      accessUrl: secret,
      host: "example.test",
      status: "connected",
      syncVersion: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  const remote = {
    accounts: ["1", "2"],
    purchases: [] as Purchase[],
    beforeReply: async () => {},
  };
  const externalId = (id: string) =>
    provider === "lunchflow" ? `lunchflow:${id}` : id;
  const seconds = (date: string) => Date.parse(`${date}T00:00:00Z`) / 1000;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      await remote.beforeReply();
      if (provider === "simplefin") {
        const wanted = url.searchParams.getAll("account");
        return Response.json({
          errors: [],
          accounts: remote.accounts
            .filter((id) => !wanted.length || wanted.includes(id))
            .map((id) => ({
              org: { domain: "bank.example", name: "Example Bank" },
              id,
              name: `Everyday Checking 432${id}`,
              currency: "USD",
              balance: "100.00",
              "balance-date": seconds("2026-09-12"),
              transactions: remote.purchases
                .filter((row) => row.account === id)
                .map((row) => ({
                  id: row.id,
                  posted: seconds(row.date),
                  amount: (-row.amount).toFixed(2),
                  description: row.name,
                  pending: false,
                })),
            })),
        });
      }
      const id = url.pathname.match(/accounts\/(\d+)/)?.[1];
      if (url.pathname.endsWith("/balance"))
        return Response.json({ balance: { amount: 100, currency: "USD" } });
      if (url.pathname.endsWith("/transactions")) {
        const rows = remote.purchases
          .filter((row) => row.account === id)
          .map((row) => ({
            id: row.id,
            accountId: Number(id),
            amount: -row.amount,
            currency: "USD",
            date: row.date,
            merchant: row.name,
            description: row.name,
            isPending: false,
          }));
        return Response.json({ transactions: rows, total: rows.length });
      }
      return Response.json({
        accounts: remote.accounts.map((id) => ({
          id: Number(id),
          name: `Everyday Checking 432${id}`,
          institution_name: "Example Bank",
          provider: "finicity",
          currency: "USD",
          status: "ACTIVE",
        })),
        total: remote.accounts.length,
      });
    }),
  );
  const importAll = (accounts: { id: string; target?: Id<"accounts"> }[]) =>
    base.owner.action(api.simplefin.importAccounts, {
      provider,
      fromDate: "2026-09-01",
      accounts: accounts.map(({ id, target }) => ({
        externalAccountId: externalId(id),
        kind: "cash" as const,
        ...(target ? { targetAccountId: target } : {}),
      })),
    });
  const sync = () => {
    vi.advanceTimersByTime(1000);
    return base.owner.action(api.simplefin.sync, { provider });
  };
  remote.purchases = [
    purchase("a-shared", "1", "2026-09-05", 18.5, "Music Service"),
    purchase("a-only", "1", "2026-09-10", 33, "Old Grocery"),
    purchase("b-shared", "2", "2026-09-05", 18.5, "Music Service"),
  ];
  await importAll([{ id: "1" }, { id: "2" }]);
  const saved = await base.accounts();
  const ids = Object.fromEntries(
    remote.accounts.map((id) => [
      id,
      saved.find((row) => row.simplefinAccountId === externalId(id))!._id,
    ]),
  );
  return {
    ...base,
    connectionId,
    secret,
    remote,
    externalId,
    importAll,
    sync,
    ids,
  };
}
describe.each(["simplefin", "lunchflow"] as const)(
  "two copies through one %s connection",
  (provider) => {
    test("stopping accounts keeps the rest syncing, then resumes over existing history", async () => {
      const f = await bridgeFixture(provider);
      const { ids, remote, connectionId } = f;
      // The provider dropped one account: the error names it.
      remote.accounts = ["2"];
      await expect(f.sync()).rejects.toThrow(
        /Everyday Checking.*no longer available.*Open it in Accounts/,
      );
      expect((await f.get(connectionId)).status).toBe("error");
      await f.detach(ids["1"]);
      expect(await f.get(ids["1"])).toMatchObject({
        manual: true,
        syncDetached: true,
        detachedProvider: provider,
      });
      expect((await f.sync()).accounts).toBe(1);

      // Data fetched before a stop is discarded, even without a lease yet.
      remote.accounts = ["1", "2"];
      remote.beforeReply = async () => {
        remote.beforeReply = async () => {};
        await f.detach(ids["2"]);
      };
      await expect(f.sync()).rejects.toThrow("changed while its data");
      // The last account stopped: imports end but the credential stays.
      const stopped = await f.get(connectionId);
      expect(stopped).toMatchObject({
        status: "disconnected",
        accessUrl: f.secret,
      });
      expect(stopped.syncLease).toBeUndefined();

      // Mapping a stopped account explicitly resumes it over its own history.
      remote.purchases.push(
        purchase("a-late", "1", "2026-09-11", 7, "Late Snack"),
      );
      await f.importAll([{ id: "1", target: ids["1"] }]);
      const resumed = await f.get(ids["1"]);
      expect(resumed).toMatchObject({
        manual: false,
        simplefinAccountId: f.externalId("1"),
      });
      expect(resumed.syncDetached).toBeUndefined();
      expect(resumed.detachedProvider).toBeUndefined();
      expect(await f.accounts()).toHaveLength(2);
      expect(await f.transactions()).toHaveLength(4);
    });

    test("merging two live copies needs no disconnect and later imports add no duplicates", async () => {
      const f = await bridgeFixture(provider);
      const pair = { sourceId: f.ids["1"], targetId: f.ids["2"] };
      expect(
        await f.owner.query(api.workspace.previewAccountMerge, pair),
      ).toMatchObject({
        eligible: true,
        bothActiveSameConnection: true,
        transactionsToMove: 1,
        duplicateTransactions: 1,
      });
      await f.merge(pair.sourceId, pair.targetId);
      expect((await f.get(f.connectionId)).status).toBe("connected");
      // The kept copy now reports the purchase only the old one had.
      f.remote.purchases.push(
        purchase("b-only", "2", "2026-09-10", 33, "Old Grocery"),
      );
      expect((await f.sync()).accounts).toBe(1);
      expect(await f.accounts()).toHaveLength(1);
      expect(
        (await f.transactions())
          .map((row) => row.simplefinTransactionId)
          .sort(),
      ).toEqual(["b-only", "b-shared"].map(f.externalId));
    });
  },
);

test("importedAccountMatch checks each bank's own institution and suggestExistingAccount requires matching currency", () => {
  const manualAccount = {
    _id: "acct-1" as Id<"accounts">,
    _creationTime: 1,
    userId: "user-1" as Id<"users">,
    importName: "Checking",
    name: "Checking",
    institution: "Alpha Bank",
    mask: "1234",
    kind: "cash" as const,
    subtype: "checking",
    balanceCents: 1000,
    currency: "USD",
    hidden: false,
    excludeNetWorth: false,
    closed: false,
    manual: true,
    updatedAt: 1,
  };
  const alphaIncoming = {
    accountId: "a",
    name: "Checking",
    mask: "1234",
    kind: "cash",
    currency: "USD",
    institution: "Alpha Bank",
  };
  const betaIncoming = {
    accountId: "b",
    name: "Checking",
    mask: "1234",
    kind: "cash",
    currency: "USD",
    institution: "Beta Bank",
  };
  expect(
    importedAccountMatch(
      [manualAccount],
      alphaIncoming,
      [alphaIncoming, betaIncoming],
    )?._id,
  ).toBe("acct-1");

  const eurIncoming = { ...alphaIncoming, accountId: "eur", currency: "EUR" };
  expect(
    suggestExistingAccount({
      ownedAccounts: [manualAccount],
      incoming: eurIncoming,
      incomingAccounts: [eurIncoming],
      disconnectedItemIds: new Set(),
      disconnectedBridgeIds: new Set(),
    }),
  ).toBeNull();
  expect(
    suggestExistingAccount({
      ownedAccounts: [manualAccount],
      incoming: alphaIncoming,
      incomingAccounts: [alphaIncoming, eurIncoming],
      disconnectedItemIds: new Set(),
      disconnectedBridgeIds: new Set(),
    })?._id,
  ).toBe("acct-1");
});
