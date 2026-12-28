/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import {
  decimalCents,
  decodeSetupToken,
  guessKind,
  importWindows,
  normalizeSimplefinAccount,
  normalizeSimplefinTransactions,
  parseAccessUrl,
  parseAccountSet,
  simplefinError,
  SimplefinFailure,
  unixDate,
} from "./lib/simplefinApi";

const modules = import.meta.glob("./**/*.ts");
const bridge = "https://bridge.simplefin.org/simplefin";
const accessUrl =
  "https://fixture-user:fixture-secret@bridge.simplefin.org/simplefin";
const claimUrl = `${bridge}/claim/FIXTURE-TOKEN`;
const setupToken = btoa(claimUrl);
const day = (date: string) =>
  Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000);
const checking = {
  org: { domain: "bank.example", name: "Fixture Bank", "sfin-url": bridge },
  id: "acct-checking",
  name: "Everyday Checking 4321",
  currency: "USD",
  balance: "1234.56",
  "available-balance": "1100.00",
  "balance-date": day("2026-09-10"),
  transactions: [
    {
      id: "tx-1",
      posted: day("2026-09-08"),
      amount: "-10.00",
      description: "FICTIONAL CAFE",
      payee: "Fictional Cafe",
      pending: false,
      mcc: "5812",
    },
    {
      id: "tx-2",
      posted: day("2026-09-09"),
      amount: "2.34",
      description: "REFUND",
      pending: false,
    },
    {
      id: "tx-3",
      posted: day("2026-09-10"),
      amount: "-5.00",
      description: "PENDING COFFEE",
      pending: true,
    },
  ],
};
const card = {
  org: { domain: "bank.example", name: "Fixture Bank" },
  id: "acct-card",
  name: "Venture Card 9876",
  currency: "USD",
  balance: "-523.10",
  "balance-date": day("2026-09-10"),
  transactions: [],
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function fixture(options: { connected?: boolean } = {}) {
  vi.stubEnv("CREDENTIALS_KEY", btoa("f".repeat(32)));
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const seeded = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      email: "simplefin-fixture@example.test",
    });
    const otherUserId = await ctx.db.insert("users", {
      email: "other-fixture@example.test",
    });
    const profileId = await ctx.db.insert("profiles", {
      userId,
      name: "Fictional owner",
      demo: false,
      reviewNew: true,
      allowPending: true,
      widgets: [],
    });
    await ctx.db.insert("profiles", {
      userId: otherUserId,
      name: "Fictional other",
      demo: false,
      reviewNew: true,
      allowPending: true,
      widgets: [],
    });
    let connectionId = null;
    if (options.connected !== false)
      connectionId = await ctx.db.insert("simplefinConnections", {
        userId,
        accessUrl,
        host: "bridge.simplefin.org",
        status: "connected",
        syncVersion: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    return { userId, otherUserId, profileId, connectionId };
  });
  const remote = {
    accounts: [structuredClone(checking), structuredClone(card)],
    errors: [] as string[],
    claims: 0,
  };
  const requests: URL[] = [];
  const fetcher = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      requests.push(url);
      if (url.href === claimUrl && init?.method === "POST") {
        remote.claims++;
        return remote.claims === 1
          ? new Response(accessUrl, { status: 200 })
          : new Response("claimed", { status: 403 });
      }
      if (url.pathname.endsWith("/accounts")) {
        const auth = init?.headers as Record<string, string>;
        if (
          auth?.Authorization !== `Basic ${btoa("fixture-user:fixture-secret")}`
        )
          return new Response("nope", { status: 403 });
        const ids = url.searchParams.getAll("account");
        const start = Number(url.searchParams.get("start-date") ?? 0);
        const end = Number(url.searchParams.get("end-date") ?? Infinity);
        const balancesOnly = url.searchParams.get("balances-only") === "1";
        return Response.json({
          errors: remote.errors,
          accounts: remote.accounts
            .filter((account) => !ids.length || ids.includes(account.id))
            .map((account) => ({
              ...account,
              transactions: balancesOnly
                ? []
                : account.transactions.filter(
                    (tx) => tx.posted >= start && tx.posted < end,
                  ),
            })),
        });
      }
      throw new Error("Unexpected fixture route");
    },
  );
  vi.stubGlobal("fetch", fetcher);
  const asUser = t.withIdentity({ subject: seeded.userId });
  const asOther = t.withIdentity({ subject: seeded.otherUserId });
  const importArgs = {
    accounts: [{ externalAccountId: "acct-checking", kind: "cash" as const }],
    fromDate: "2026-09-01",
  };
  return {
    t,
    ...seeded,
    asUser,
    asOther,
    remote,
    fetcher,
    requests,
    importArgs,
  };
}

describe("SimpleFIN protocol helpers", () => {
  test("reads optional category hints and accepts only complete merchant codes", () => {
    const hints = [
      { mcc: 5411 },
      { extra: { mcc: "5541" } },
      { extra: { category: "Coffee" } },
      { category: "Groceries" },
      { mcc: "541199" },
      { extra: ["Groceries"] },
      {},
    ];
    const account = parseAccountSet({
      accounts: [
        {
          ...checking,
          transactions: hints.map((hint, i) => ({
            id: `hint-${i}`,
            posted: day("2026-09-08"),
            amount: "-10.00",
            description: "Fictional purchase",
            ...hint,
          })),
        },
      ],
    }).accounts[0];
    expect(
      normalizeSimplefinTransactions(
        account,
        "2026-09-01",
        "2026-09-30",
      ).transactions.map((tx) => tx.category),
    ).toEqual(["Groceries", "Fuel", "Coffee", "Groceries", "", "", ""]);
  });

  test("decodes setup tokens, splits access URLs, and refuses unsafe hosts", () => {
    expect(decodeSetupToken(` ${setupToken} `)).toBe(claimUrl);
    expect(() => decodeSetupToken("not base64!!")).toThrow("SETUP_TOKEN");
    expect(() =>
      decodeSetupToken(btoa("http://bridge.simplefin.org/x")),
    ).toThrow("SETUP_TOKEN");
    expect(() => decodeSetupToken(btoa("https://localhost/claim"))).toThrow(
      "SETUP_TOKEN",
    );
    expect(() => decodeSetupToken(btoa("https://10.0.0.1/claim"))).toThrow(
      "SETUP_TOKEN",
    );
    const parsed = parseAccessUrl(accessUrl);
    expect(parsed).toEqual({
      base: bridge,
      authorization: `Basic ${btoa("fixture-user:fixture-secret")}`,
      host: "bridge.simplefin.org",
    });
    expect(() =>
      parseAccessUrl("https://bridge.simplefin.org/simplefin"),
    ).toThrow("INVALID_RESPONSE");
    expect(simplefinError(new SimplefinFailure("CLAIMED"))).toContain(
      "already used",
    );
    expect(simplefinError(new Error(`private ${accessUrl}`))).not.toContain(
      "fixture-secret",
    );
  });
  test("parses decimals, dates, windows, kinds, and signed balances", () => {
    expect(decimalCents("-12.30")).toBe(-1230);
    expect(decimalCents("0.005")).toBe(1);
    expect(decimalCents("+100")).toBe(10000);
    expect(decimalCents(7.5)).toBe(750);
    expect(() => decimalCents("12,30")).toThrow("INVALID_RESPONSE");
    expect(unixDate(day("2026-02-28"))).toBe("2026-02-28");
    expect(unixDate("nope")).toBeUndefined();
    expect(importWindows("2026-01-01", "2026-01-01")).toEqual([
      { from: "2026-01-01", to: "2026-01-01" },
    ]);
    expect(importWindows("2026-01-01", "2026-07-19")).toHaveLength(5);
    expect(importWindows("2026-01-01", "2026-07-19").at(-1)).toEqual({
      from: "2026-06-30",
      to: "2026-07-19",
    });
    expect(guessKind({ name: "Roth IRA", holdings: 0 })).toBe("investment");
    expect(guessKind({ name: "Anything", holdings: 3 })).toBe("investment");
    expect(guessKind({ name: "Demo Savings", holdings: 1 })).toBe("cash");
    expect(guessKind({ name: "Venture X", holdings: 0 })).toBe("credit");
    expect(guessKind({ name: "Home Mortgage", holdings: 0 })).toBe("loan");
    expect(guessKind({ name: "360 Checking", holdings: 0 })).toBe("cash");
    // Cash-back card names must not read as cash accounts.
    expect(
      guessKind({ name: "Blue Cash Everyday® (4008)", holdings: 0 }),
    ).toBe("credit");
    expect(guessKind({ name: "Double Cash", holdings: 0 })).toBe("credit");
    expect(guessKind({ name: "Aeroplan (5566)", holdings: 0 })).toBe("credit");
    expect(
      guessKind({ name: "Cash Management (Individual)", holdings: 0 }),
    ).toBe("cash");
    expect(guessKind({ name: "Platinum Savings", holdings: 0 })).toBe("cash");
    expect(guessKind({ name: "Freedom Checking", holdings: 0 })).toBe("cash");
    expect(
      guessKind({ name: "Navy Federal Credit Union Checking", holdings: 0 }),
    ).toBe("cash");
    expect(
      guessKind({ name: "Line of Credit", holdings: 0, balanceCents: -50000 }),
    ).toBe("loan");
    // Card issuers and owed balances settle names that say nothing.
    expect(
      guessKind({
        name: "Everyday (4008)",
        holdings: 0,
        institution: "American Express",
      }),
    ).toBe("credit");
    expect(
      guessKind({ name: "Rewards (1234)", holdings: 0, balanceCents: -21045 }),
    ).toBe("credit");
    expect(
      guessKind({ name: "Rewards (1234)", holdings: 0, balanceCents: 21045 }),
    ).toBe("cash");
    const set = parseAccountSet({
      errors: ["Fixture Bank needs re-authentication"],
      accounts: [checking, { ...card, balance: "abc" }],
    });
    expect(set.errors).toEqual(["Fixture Bank needs re-authentication"]);
    expect(set.accounts[1].balanceCents).toBeNull();
    const [parsedChecking] = set.accounts;
    expect(
      normalizeSimplefinAccount(parsedChecking, {
        externalAccountId: "acct-checking",
        kind: "cash",
      }),
    ).toMatchObject({
      mask: "4321",
      balanceCents: 123456,
      availableCents: 110000,
      institution: "Fixture Bank",
    });
    const parsedCard = parseAccountSet({ accounts: [card] }).accounts[0];
    expect(
      normalizeSimplefinAccount(parsedCard, {
        externalAccountId: "acct-card",
        kind: "credit",
      }).balanceCents,
    ).toBe(52310);
    expect(() =>
      normalizeSimplefinAccount(
        { ...parsedCard, currency: "CAD" },
        { externalAccountId: "acct-card", kind: "credit" },
      ),
    ).toThrow("USD");
    const result = normalizeSimplefinTransactions(
      parsedChecking,
      "2026-09-01",
      "2026-09-08",
    );
    expect(result.transactions).toEqual([
      {
        externalId: "tx-1",
        externalAccountId: "acct-checking",
        date: "2026-09-08",
        amountCents: 1000,
        name: "FICTIONAL CAFE",
        merchant: "Fictional Cafe",
        category: "Restaurants",
      },
    ]);
    expect(result.skippedPending).toBe(1);
    expect(
      normalizeSimplefinTransactions(
        parsedChecking,
        "2026-09-01",
        "2026-09-30",
      ).transactions.map((row) => row.amountCents),
    ).toEqual([1000, -234]);
  });
});
describe("SimpleFIN connections", () => {
  test("claims a token once, seals the access URL, and never returns it", async () => {
    const { t, asUser, asOther, profileId, remote } = await fixture({
      connected: false,
    });
    vi.stubEnv(
      "CREDENTIALS_KEY",
      btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))),
    );
    expect(await asUser.query(api.simplefin.status, {})).toMatchObject({
      availableToUser: true,
      connection: null,
    });
    await expect(
      asUser.action(api.simplefin.connect, { setupToken: "garbage" }),
    ).rejects.toThrow("setup token");
    const connected = await asUser.action(api.simplefin.connect, {
      setupToken,
    });
    expect(connected.host).toBe("bridge.simplefin.org");
    expect(connected.preview?.accounts.map((row) => row.kind)).toEqual([
      "cash",
      "credit",
    ]);
    expect(JSON.stringify(connected)).not.toContain("fixture-secret");
    const rows = await t.run((ctx) =>
      ctx.db.query("simplefinConnections").collect(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].accessUrl.startsWith("enc1.")).toBe(true);
    expect(rows[0].accessUrl).not.toContain("fixture-secret");
    const status = await asUser.query(api.simplefin.status, {});
    expect(status.connection).toMatchObject({
      status: "connected",
      sealed: true,
    });
    expect(JSON.stringify(status)).not.toContain("fixture");
    // The same token cannot be claimed twice; the bridge answers 403.
    await expect(
      asUser.action(api.simplefin.connect, { setupToken }),
    ).rejects.toThrow("already used");
    expect(remote.claims).toBe(2);
    // Sealed credentials still authorize live requests.
    const preview = await asUser.action(api.simplefin.preview, {});
    expect(preview.accounts).toHaveLength(2);
    await expect(asOther.action(api.simplefin.preview, {})).rejects.toThrow(
      "Connect SimpleFIN",
    );
    await t.run((ctx) => ctx.db.patch(profileId, { demo: true }));
    await expect(asUser.action(api.simplefin.preview, {})).rejects.toThrow(
      "personal workspace",
    );
    await t.run((ctx) => ctx.db.patch(profileId, { demo: false }));
    vi.stubEnv("CREDENTIALS_KEY", "");
    await expect(asUser.action(api.simplefin.preview, {})).rejects.toThrow(
      "CREDENTIALS_KEY",
    );
  });
  test("rate limits connection attempts", async () => {
    const { asUser } = await fixture();
    for (let attempt = 0; attempt < 10; attempt++)
      await expect(
        asUser.action(api.simplefin.connect, { setupToken: "garbage" }),
      ).rejects.toThrow("setup token");
    await expect(
      asUser.action(api.simplefin.connect, { setupToken: "garbage" }),
    ).rejects.toThrow("Too many");
  });
  test("imports reviewed accounts, then retries keep annotations, receipts and splits", async () => {
    const { t, asUser, userId, remote, importArgs } = await fixture();
    const preview = await asUser.action(api.simplefin.preview, {});
    expect(JSON.stringify(preview)).not.toContain("fixture-secret");
    const first = await asUser.action(api.simplefin.importAccounts, importArgs);
    expect(first).toMatchObject({ accounts: 1, imported: 2, updated: 0 });
    const accounts = await t.run((ctx) => ctx.db.query("accounts").collect());
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      name: "Everyday Checking 4321",
      institution: "Fixture Bank",
      mask: "4321",
      balanceCents: 123456,
      manual: false,
      simplefinAccountId: "acct-checking",
    });
    expect(
      await t.run((ctx) => ctx.db.query("balances").collect()),
    ).toHaveLength(1);
    const row = (
      await t.run((ctx) => ctx.db.query("transactions").collect())
    ).find((tx) => tx.simplefinTransactionId === "tx-1")!;
    expect(row).toMatchObject({ amountCents: 1000, source: "simplefin" });
    await asUser.mutation(api.transactions.update, {
      id: row._id,
      patch: {
        notes: "Preserve this annotation",
        reviewed: true,
        hidden: true,
        splits: [
          { categoryId: row.categoryId, amountCents: 600 },
          { categoryId: row.categoryId, amountCents: 400 },
        ],
      },
    });
    const storageId = await t.run((ctx) =>
      ctx.storage.store(
        new Blob(["fictional receipt"], { type: "application/pdf" }),
      ),
    );
    await t.mutation(internal.transactions.attachStored, {
      userId,
      transactionId: row._id,
      storageId,
      name: "fictional.pdf",
      contentType: "application/pdf",
      size: 17,
    });
    remote.accounts[0].transactions[0].amount = "-15.00";
    remote.accounts[0].balance = "1200.00";
    // A repeat sync re-reads only a few days before the last import. Date the
    // last import just after the fixture rows so the retry covers them on any
    // wall-clock day.
    await t.run(async (ctx) => {
      for (const connection of await ctx.db
        .query("simplefinConnections")
        .collect())
        await ctx.db.patch(connection._id, { toDate: "2026-09-11" });
    });
    const second = await asUser.action(api.simplefin.sync, {});
    expect(second).toMatchObject({ imported: 0, updated: 2 });
    const updated = (await t.run((ctx) => ctx.db.get(row._id)))!;
    expect(updated).toMatchObject({
      amountCents: 1500,
      notes: "Preserve this annotation",
      hidden: true,
      reviewed: false,
      splits: [],
      attachmentCount: 1,
    });
    expect(updated.splitDraft?.map((split) => split.amountCents)).toEqual([
      600, 400,
    ]);
    expect(
      await t.run((ctx) => ctx.db.query("transactions").collect()),
    ).toHaveLength(2);
    expect(
      (await t.run((ctx) => ctx.db.query("accounts").collect()))[0]
        .balanceCents,
    ).toBe(120000);
    const status = await asUser.query(api.simplefin.status, {});
    expect(status.connection).toMatchObject({
      status: "connected",
      accounts: 1,
      toDate: new Date().toISOString().slice(0, 10),
    });
  });
  test("a repeat import re-reads a short overlap and refuses windows older than five years", async () => {
    const { asUser, requests, importArgs } = await fixture();
    await asUser.action(api.simplefin.importAccounts, importArgs);
    requests.length = 0;
    await asUser.action(api.simplefin.sync, {});
    const today = new Date().toISOString().slice(0, 10);
    const overlap = new Date(`${today}T00:00:00Z`);
    overlap.setUTCDate(overlap.getUTCDate() - 5);
    expect(requests[0].searchParams.get("start-date")).toBe(
      String(Math.floor(overlap.getTime() / 1000)),
    );
    expect(requests[0].searchParams.getAll("account")).toEqual([
      "acct-checking",
    ]);
    await expect(
      asUser.action(api.simplefin.importAccounts, {
        ...importArgs,
        fromDate: "2015-01-01",
      }),
    ).rejects.toThrow("five years");
  });
  test("mapping requires matching type, a cutover date, and the owner's own accounts", async () => {
    const { t, asUser, asOther, userId, otherUserId } = await fixture();
    const manual = await t.run((ctx) =>
      ctx.db.insert("accounts", {
        userId,
        name: "Manual checking",
        institution: "Manual",
        mask: "",
        kind: "cash",
        subtype: "checking",
        balanceCents: 0,
        currency: "USD",
        hidden: false,
        excludeNetWorth: false,
        closed: false,
        manual: true,
        updatedAt: Date.now(),
      }),
    );
    await t.run(async (ctx) => {
      const groupId = await ctx.db.insert("groups", {
        userId,
        name: "Expenses",
        kind: "expense",
        order: 0,
      });
      const categoryId = await ctx.db.insert("categories", {
        userId,
        groupId,
        name: "Uncategorized",
        emoji: "•",
        order: 0,
        enabled: true,
      });
      const merchantId = await ctx.db.insert("merchants", {
        userId,
        name: "Older purchase",
        normalizedName: "older purchase",
        color: "#64748b",
        transactionCount: 1,
      });
      await ctx.db.insert("transactions", {
        userId,
        accountId: manual,
        merchantId,
        categoryId,
        date: "2026-09-05",
        amountCents: 500,
        originalName: "Older purchase",
        notes: "",
        tagIds: [],
        reviewed: true,
        hidden: false,
        pending: false,
        splits: [],
        source: "manual",
        searchText: "older purchase",
        updatedAt: Date.now(),
        editedFields: [],
      });
    });
    const mapped = {
      accounts: [
        {
          externalAccountId: "acct-checking",
          targetAccountId: manual,
          kind: "cash" as const,
        },
      ],
    };
    await expect(
      asUser.action(api.simplefin.importAccounts, {
        ...mapped,
        fromDate: "2026-09-01",
      }),
    ).rejects.toThrow("after 2026-09-05");
    await expect(
      asUser.action(api.simplefin.importAccounts, {
        accounts: [{ ...mapped.accounts[0], kind: "credit" as const }],
        fromDate: "2026-09-06",
      }),
    ).rejects.toThrow("same account type");
    const otherAccount = await t.run((ctx) =>
      ctx.db.insert("accounts", {
        userId: otherUserId,
        name: "Someone else's",
        institution: "Manual",
        mask: "",
        kind: "cash",
        subtype: "checking",
        balanceCents: 0,
        currency: "USD",
        hidden: false,
        excludeNetWorth: false,
        closed: false,
        manual: true,
        updatedAt: Date.now(),
      }),
    );
    await expect(
      asUser.action(api.simplefin.importAccounts, {
        accounts: [{ ...mapped.accounts[0], targetAccountId: otherAccount }],
        fromDate: "2026-09-06",
      }),
    ).rejects.toThrow("unavailable");
    const result = await asUser.action(api.simplefin.importAccounts, {
      ...mapped,
      fromDate: "2026-09-06",
    });
    expect(result).toMatchObject({ imported: 2 });
    const account = (await t.run((ctx) => ctx.db.get(manual)))!;
    expect(account).toMatchObject({
      institution: "Fixture Bank",
      manual: false,
      simplefinImportFromDate: "2026-09-06",
      balanceCents: 123456,
    });
    await expect(asOther.action(api.simplefin.preview, {})).rejects.toThrow(
      "Connect SimpleFIN",
    );
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("accounts")
          .withIndex("by_userId", (q) => q.eq("userId", otherUserId))
          .collect(),
      ),
    ).toHaveLength(1);
  });
  test("stopping imports fences in-flight writes; removing forgets the token", async () => {
    const { t, asUser, asOther, userId, importArgs, remote } = await fixture();
    await asUser.action(api.simplefin.importAccounts, importArgs);
    const connection = (await asUser.query(api.simplefin.status, {}))
      .connection!;
    await expect(
      asOther.mutation(api.simplefin.disconnect, {
        connectionId: connection._id,
      }),
    ).rejects.toThrow("unavailable");
    await asUser.mutation(api.simplefin.disconnect, {
      connectionId: connection._id,
    });
    await expect(asUser.action(api.simplefin.sync, {})).rejects.toThrow(
      "Review and import",
    );
    const stopped = (await t.run((ctx) => ctx.db.get(connection._id)))!;
    const parsed = parseAccountSet({ accounts: remote.accounts }).accounts[0];
    const prepared = {
      selection: { externalAccountId: "acct-checking", kind: "cash" as const },
      account: normalizeSimplefinAccount(parsed, {
        externalAccountId: "acct-checking",
        kind: "cash",
      }),
      fromDate: "2026-09-01",
    };
    await expect(
      t.mutation(internal.simplefinInternal.begin, {
        userId,
        accounts: [prepared],
        reconnect: true,
        expectedVersion: stopped.syncVersion - 1,
      }),
    ).rejects.toThrow("changed while its data was loading");
    const begin = await t.mutation(internal.simplefinInternal.begin, {
      userId,
      accounts: [prepared],
      reconnect: true,
      expectedVersion: stopped.syncVersion,
    });
    await asUser.mutation(api.simplefin.disconnect, {
      connectionId: connection._id,
    });
    await expect(
      t.mutation(internal.simplefinInternal.ingest, {
        connectionId: begin.connectionId,
        version: begin.version,
        accountId: begin.mappings[0].accountId,
        transactions: [],
      }),
    ).rejects.toThrow("stopped or superseded");
    await asUser.mutation(api.simplefin.remove, {});
    expect(
      (await asUser.query(api.simplefin.status, {})).connection,
    ).toBeNull();
    const accounts = await t.run((ctx) => ctx.db.query("accounts").collect());
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ manual: true });
    expect(accounts[0].simplefinConnectionId).toBeUndefined();
    expect(
      await t.run((ctx) => ctx.db.query("transactions").collect()),
    ).toHaveLength(2);
  });
  test("a full workspace cannot be pushed past its readable account limit", async () => {
    const { t, asUser, userId, importArgs } = await fixture();
    await asUser.action(api.simplefin.importAccounts, importArgs);
    await t.run(async (ctx) => {
      for (let index = 1; index < 200; index++)
        await ctx.db.insert("accounts", {
          userId,
          name: `Fictional account ${index}`,
          institution: "Manual",
          mask: "",
          kind: "cash",
          subtype: "checking",
          balanceCents: 0,
          currency: "USD",
          hidden: false,
          excludeNetWorth: false,
          closed: false,
          manual: true,
          updatedAt: Date.now(),
        });
    });
    await expect(
      asUser.action(api.simplefin.importAccounts, {
        ...importArgs,
        accounts: [{ externalAccountId: "acct-card", kind: "credit" }],
      }),
    ).rejects.toThrow("200 accounts");
    expect(
      await t.run((ctx) => ctx.db.query("accounts").collect()),
    ).toHaveLength(200);
  });
});

test("SimpleFIN holdings retain fractional shares and never substitute purchase price or ambiguous basis", async () => {
  const { parseSimplefinHoldings } = await import("./lib/simplefinApi");
  const holding = {
    id: "fictional-position",
    description: "Fictional fund",
    symbol: "DEMO",
    shares: "2.5",
    market_value: "125.50",
    currency: "USD",
    cost_basis: "10.00",
    purchase_price: "4.00",
    created: 1,
  };
  expect(parseSimplefinHoldings([holding])).toEqual([
    {
      id: holding.id,
      name: holding.description,
      symbol: "DEMO",
      quantity: 2.5,
      valueCents: 12550,
      price: 50.2,
      currency: "USD",
    },
  ]);
  expect(parseSimplefinHoldings(undefined)).toBeNull();
  expect(() => parseSimplefinHoldings([holding, holding])).toThrow();
  expect(() =>
    parseSimplefinHoldings([{ ...holding, market_value: "not a number" }]),
  ).toThrow();
  expect(
    parseSimplefinHoldings([
      { ...holding, shares: "0", market_value: "0" },
    ])?.[0].price,
  ).toBeNull();
});

test("SimpleFIN holdings publish through the full import path, keep stable IDs and preserve snapshots on malformed input", async () => {
  const f = await fixture({ connected: true });
  const holding = {
    id: "fictional-position",
    description: "Fictional fund",
    symbol: "DEMO",
    shares: "2.5",
    market_value: "125.50",
    currency: "USD",
  };
  Object.assign(f.remote.accounts[0], {
    name: "Fictional brokerage",
    holdings: [holding],
    transactions: [],
  });
  await f.asUser.action(api.simplefin.importAccounts, {
    ...f.importArgs,
    accounts: [{ externalAccountId: "acct-checking", kind: "investment" }],
  });
  const first = await f.t.run((ctx) =>
    ctx.db.query("investmentHoldings").first(),
  );
  expect(first).toMatchObject({
    quantity: 2.5,
    valueCents: 12550,
    price: 50.2,
    basisCents: null,
    priceDate: null,
    simplefinConnectionId: f.connectionId,
  });
  expect(
    (await f.asUser.query(api.investments.overview, {})).holdings,
  ).toHaveLength(1);
  expect(
    (await f.asOther.query(api.investments.overview, {})).holdings,
  ).toHaveLength(0);
  await f.asUser.action(api.simplefin.sync, {});
  expect(
    (await f.t.run((ctx) => ctx.db.query("investmentHoldings").first()))?._id,
  ).toBe(first?._id);
  Object.assign(f.remote.accounts[0], {
    holdings: [{ ...holding, market_value: "bad" }],
  });
  const result = await f.asUser.action(api.simplefin.sync, {});
  expect(result.warning).toContain("Previous holdings are kept");
  expect(
    (await f.t.run((ctx) => ctx.db.query("investmentHoldings").first()))
      ?.valueCents,
  ).toBe(12550);
  Object.assign(f.remote.accounts[0], { holdings: [] });
  await f.asUser.action(api.simplefin.sync, {});
  expect(
    await f.t.run((ctx) => ctx.db.query("investmentHoldings").collect()),
  ).toHaveLength(0);
  expect(
    await f.t.run((ctx) => ctx.db.query("investmentSecurities").collect()),
  ).toHaveLength(0);
});

test("SimpleFIN enriches only untouched uncategorized rows when a hint arrives later", async () => {
  const { t, asUser, userId, remote, importArgs } = await fixture();
  remote.accounts[0].transactions = Array.from({ length: 5 }, (_, i) => ({
    id: `late-${i}`,
    posted: day("2026-09-08"),
    amount: "-10.00",
    description: "FICTIONAL PURCHASE",
    pending: false,
  }));
  const { fuelId, groceriesId } = await t.run(async (ctx) => {
    const groupId = await ctx.db.insert("groups", {
      userId,
      name: "Everyday",
      kind: "expense",
      order: 0,
    });
    return {
      fuelId: await ctx.db.insert("categories", {
        userId,
        groupId,
        name: "Fuel",
        emoji: "•",
        order: 0,
        enabled: true,
      }),
      groceriesId: await ctx.db.insert("categories", {
        userId,
        groupId,
        name: "Groceries",
        emoji: "•",
        order: 1,
        enabled: true,
      }),
    };
  });
  await asUser.action(api.simplefin.importAccounts, importArgs);
  const before = await t.run((ctx) => ctx.db.query("transactions").collect());
  const row = (i: number) =>
    before.find((tx) => tx.simplefinTransactionId === `late-${i}`)!;
  await t.run(async (ctx) => {
    await ctx.db.patch(row(1)._id, { reviewed: true });
    await ctx.db.patch(row(2)._id, { editedFields: ["categoryId"] });
    await ctx.db.patch(row(3)._id, {
      splits: [
        { categoryId: row(3).categoryId, amountCents: 500 },
        { categoryId: row(3).categoryId, amountCents: 500 },
      ],
    });
    await ctx.db.patch(row(4)._id, { categoryId: groceriesId });
  });
  for (const tx of remote.accounts[0].transactions)
    Object.assign(tx, { mcc: "5541" });
  await asUser.action(api.simplefin.importAccounts, importArgs);
  const after = await t.run((ctx) => ctx.db.query("transactions").collect());
  expect(after).toHaveLength(5);
  for (let i = 0; i < 5; i++) {
    expect(after.find((tx) => tx._id === row(i)._id)?.categoryId).toBe(
      i === 0 ? fuelId : i === 4 ? groceriesId : row(i).categoryId,
    );
  }
});

test("SimpleFIN recognizes investment names without classifying investor checking as brokerage", () => {
  for (const name of [
    "Stocks ...837",
    "Mutual Funds ...262",
    "Investment Account",
    "Roth IRA",
  ]) {
    expect(guessKind({ name, holdings: 0 })).toBe("investment");
  }
  expect(guessKind({ name: "Investor Checking", holdings: 0 })).toBe("cash");
  expect(guessKind({ name: "Gift", holdings: 0 })).toBe("cash");
  expect(guessKind({ name: "Gift", holdings: 2 })).toBe("investment");
});

test("SimpleFIN asset types can be corrected without changing provider balances or history", async () => {
  const { t, asUser, asOther, importArgs } = await fixture();
  await asUser.action(api.simplefin.importAccounts, importArgs);
  const account = (await t.run((ctx) => ctx.db.query("accounts").collect()))[0];
  const input = {
    id: account._id,
    name: account.name,
    institution: account.institution,
    mask: account.mask,
    kind: "investment" as const,
    subtype: "brokerage",
    balanceCents: account.balanceCents,
    currency: account.currency,
    hidden: account.hidden,
    excludeNetWorth: account.excludeNetWorth,
    closed: account.closed,
  };
  await expect(
    asOther.mutation(api.workspace.saveAccount, input),
  ).rejects.toThrow();
  await expect(
    asUser.mutation(api.workspace.saveAccount, { ...input, balanceCents: 1 }),
  ).rejects.toThrow();
  await expect(
    asUser.mutation(api.workspace.saveAccount, {
      ...input,
      kind: "asset",
      subtype: "property",
    }),
  ).rejects.toThrow();
  const history = await t.run((ctx) => ctx.db.query("balances").collect());
  await asUser.mutation(api.workspace.saveAccount, input);
  expect(await t.run((ctx) => ctx.db.get(account._id))).toMatchObject({
    kind: "investment",
    balanceCents: account.balanceCents,
    simplefinAccountId: account.simplefinAccountId,
  });
  expect(await t.run((ctx) => ctx.db.query("balances").collect())).toEqual(
    history,
  );
});

test("A SimpleFIN account imported as cash can become a credit card, mirroring its balance and history", async () => {
  const f = await fixture({ connected: true });
  // The bridge sends a card with an owed balance; the owner accepted the cash guess.
  Object.assign(f.remote.accounts[0], {
    name: "Blue Cash Everyday (4008)",
    balance: "-210.45",
  });
  await f.asUser.action(api.simplefin.importAccounts, {
    ...f.importArgs,
    accounts: [{ externalAccountId: "acct-checking", kind: "cash" as const }],
  });
  const account = (
    await f.t.run((ctx) => ctx.db.query("accounts").collect())
  )[0];
  expect(account).toMatchObject({ kind: "cash", balanceCents: -21045 });
  await f.asUser.mutation(api.workspace.saveAccount, {
    id: account._id,
    name: account.name,
    institution: account.institution,
    mask: account.mask,
    kind: "credit",
    subtype: "credit card",
    balanceCents: account.balanceCents,
    currency: account.currency,
    hidden: account.hidden,
    excludeNetWorth: account.excludeNetWorth,
    closed: account.closed,
    paymentPlan: "minimum",
  });
  const corrected = await f.t.run((ctx) => ctx.db.get(account._id));
  expect(corrected).toMatchObject({
    kind: "credit",
    subtype: "credit card",
    balanceCents: 21045,
    paymentPlan: "minimum",
    simplefinAccountId: "acct-checking",
  });
  const history = await f.t.run((ctx) => ctx.db.query("balances").collect());
  expect(history.map((row) => row.balanceCents)).toEqual([21045]);
  // The daily import reads the corrected type, so the owed amount stays positive.
  await f.asUser.action(api.simplefin.sync, {});
  expect(await f.t.run((ctx) => ctx.db.get(account._id))).toMatchObject({
    kind: "credit",
    balanceCents: 21045,
  });
  expect(
    (await f.t.run((ctx) => ctx.db.query("balances").collect())).map(
      (row) => row.balanceCents,
    ),
  ).toEqual([21045]);
});

test("SimpleFIN keeps brokerage activity out of Transactions until the owner opts in, and removal takes it back out", async () => {
  const f = await fixture({ connected: true });
  Object.assign(f.remote.accounts[0], { name: "Fictional brokerage" });
  const investment = {
    externalAccountId: "acct-checking",
    kind: "investment" as const,
  };
  const first = await f.asUser.action(api.simplefin.importAccounts, {
    ...f.importArgs,
    accounts: [investment],
  });
  expect(first.imported).toBe(0);
  expect(
    await f.t.run((ctx) => ctx.db.query("transactions").collect()),
  ).toHaveLength(0);
  // The account itself, with its balance, still arrives.
  const account = await f.t.run((ctx) => ctx.db.query("accounts").first());
  expect(account).toMatchObject({ kind: "investment", balanceCents: 123456 });
  await f.t.run((ctx) =>
    ctx.db.patch(f.profileId, { investmentActivity: true }),
  );
  const second = await f.asUser.action(api.simplefin.importAccounts, {
    ...f.importArgs,
    accounts: [investment],
  });
  expect(second.imported).toBe(2);
  expect(await f.asUser.query(api.transactions.investmentActivity, {})).toEqual(
    { count: 2, capped: false },
  );
  expect(
    await f.t.run((ctx) => ctx.db.query("merchants").collect()),
  ).toHaveLength(2);
  let result = { done: false, removed: 0 };
  while (!result.done)
    result = await f.asUser.mutation(
      api.transactions.removeInvestmentActivity,
      {},
    );
  expect(
    await f.t.run((ctx) => ctx.db.query("transactions").collect()),
  ).toHaveLength(0);
  // Merchants that only existed for the removed trades go with them.
  expect(
    await f.t.run((ctx) => ctx.db.query("merchants").collect()),
  ).toHaveLength(0);
  expect(await f.asUser.query(api.transactions.investmentActivity, {})).toEqual(
    { count: 0, capped: false },
  );
  expect(await f.t.run((ctx) => ctx.db.query("accounts").first())).not.toBe(
    null,
  );
});

test("SimpleFIN credential replacement preserves existing account mappings, suggests rotated accounts, and records pre-lease auth failures", async () => {
  const f = await fixture({ connected: true });
  await f.asUser.action(api.simplefin.importAccounts, f.importArgs);
  const original = (await f.t.run((ctx) => ctx.db.query("accounts").first()))!;
  // Simulate a new setup token where checking kept its ID and card rotated.
  f.remote.claims = 0;
  const reconnected = await f.asUser.action(api.simplefin.connect, {
    setupToken,
  });
  expect(
    reconnected.preview?.accounts.find((a) => a.externalId === "acct-checking"),
  ).toMatchObject({
    alreadyImported: true,
    martenAccountId: original._id,
  });
  // Now rotate checking's externalId and verify preview suggests the existing account.
  f.remote.accounts[0].id = "acct-checking-v2";
  const rotatedPreview = await f.asUser.action(api.simplefin.preview, {});
  expect(
    rotatedPreview.accounts.find((a) => a.externalId === "acct-checking-v2"),
  ).toMatchObject({
    alreadyImported: false,
    suggestedAccountId: original._id,
  });
  // Mapping the rotated externalId onto the original account keeps one account and no duplicate txs.
  await f.asUser.action(api.simplefin.importAccounts, {
    fromDate: "2026-09-01",
    accounts: [
      {
        externalAccountId: "acct-checking-v2",
        targetAccountId: original._id,
        kind: "cash",
      },
    ],
  });
  expect(await f.t.run((ctx) => ctx.db.query("accounts").collect())).toHaveLength(
    1,
  );
  expect(
    await f.t.run((ctx) => ctx.db.query("transactions").collect()),
  ).toHaveLength(2);
  // Pre-lease auth error persists status="error" and attention="reconnect".
  f.fetcher.mockImplementationOnce(
    async () => new Response("unauthorized", { status: 403 }),
  );
  await expect(f.asUser.action(api.simplefin.sync, {})).rejects.toThrow();
  const status = await f.asUser.query(api.simplefin.status, {});
  expect(status.connection).toMatchObject({
    status: "error",
    attention: "reconnect",
  });
});

test("one import shares a fallback category and applies rules to each new row", async () => {
  const { t, userId, asUser, remote, importArgs } = await fixture();
  remote.accounts[0].transactions = ["CAFE", "SHOP", "CAFE"].map(
    (description, i) => ({
      id: `purchase-${i}`,
      posted: day("2026-09-08") + i * 86400,
      amount: `-${i + 1}.00`,
      description,
      pending: false,
    }),
  );
  await t.run((ctx) =>
    ctx.db.insert("rules", {
      userId,
      name: "Review cafe purchases",
      enabled: true,
      order: 0,
      match: "all",
      conditions: [{ field: "statement", operator: "contains", value: "CAFE" }],
      actions: { reviewed: true },
    }),
  );
  await asUser.action(api.simplefin.importAccounts, importArgs);
  await t.run(async (ctx) => {
    const groups = await ctx.db.query("groups").collect();
    const categories = await ctx.db.query("categories").collect();
    expect(groups).toMatchObject([{ kind: "expense", order: 0 }]);
    expect(categories).toMatchObject([
      { groupId: groups[0]._id, name: "Uncategorized", enabled: true, order: 0 },
    ]);
    const rows = await ctx.db.query("transactions").collect();
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.categoryId).toBe(categories[0]._id);
      expect(row.reviewed).toBe(row.originalName === "CAFE");
    }
  });
});

test("routine SimpleFIN sync skips workspace account scans and reuses mapped account reads", async () => {
  const { t, userId, connectionId } = await fixture({ connected: true });
  const today = new Date().toISOString().slice(0, 10);
  const logoUrl = `data:image/png;base64,${"A".repeat(150_000)}`;
  const mappedIds = await t.run(async (ctx) => {
    const ids = [];
    for (let i = 0; i < 5; i++) {
      const accountId = await ctx.db.insert("accounts", {
        userId,
        name: `Fictional SimpleFIN ${i}`,
        institution: "Fixture Bank",
        mask: `100${i}`,
        kind: "cash",
        subtype: "checking",
        balanceCents: 100_000 + i * 100,
        currency: "USD",
        hidden: false,
        excludeNetWorth: false,
        closed: false,
        manual: false,
        simplefinConnectionId: connectionId!,
        simplefinAccountId: `acct-sf-${i}`,
        bankProvider: "simplefin",
        simplefinImportFromDate: "2026-09-01",
        updatedAt: Date.now(),
      });
      await ctx.db.insert("balances", {
        userId,
        accountId,
        date: today,
        balanceCents: 100_000 + i * 100,
      });
      ids.push(accountId);
    }
    const plaidItemId = await ctx.db.insert("plaidItems", {
      userId,
      plaidItemId: "plaid-item-fixture",
      accessToken: "sealed-fixture-token",
      institutionId: "ins_fixture",
      institution: "Fixture Plaid Bank",
      environment: "sandbox",
      status: "connected",
      products: ["transactions"],
    });
    for (let i = 0; i < 15; i++) {
      await ctx.db.insert("accounts", {
        userId,
        name: `Fictional Plaid ${i}`,
        institution: "Fixture Plaid Bank",
        mask: `200${i}`,
        kind: "cash",
        subtype: "checking",
        balanceCents: 50_000,
        currency: "USD",
        hidden: false,
        excludeNetWorth: false,
        closed: false,
        manual: false,
        itemId: plaidItemId,
        plaidAccountId: `plaid-acct-${i}`,
        logoUrl,
        updatedAt: Date.now(),
      });
    }
    return ids;
  });

  const preparedAccounts = mappedIds.map((accountId, i) => ({
    selection: {
      externalAccountId: `acct-sf-${i}`,
      targetAccountId: accountId,
      kind: "cash" as const,
    },
    account: {
      externalId: `acct-sf-${i}`,
      name: `Fictional SimpleFIN ${i}`,
      institution: "Fixture Bank",
      mask: `100${i}`,
      kind: "cash" as const,
      subtype: "checking",
      balanceCents: 100_000 + i * 100,
      currency: "USD" as const,
      lastUpdated: day("2026-09-10"),
    },
    fromDate: "2026-09-01",
  }));

  const { begin, metrics } = await t.run(async (ctx) => {
    const result = await ctx.runMutation(internal.simplefinInternal.begin, {
      userId,
      accounts: preparedAccounts,
      reconnect: false,
      expectedVersion: 0,
    });
    return {
      begin: result,
      metrics: await ctx.meta.getTransactionMetrics(),
    };
  });

  expect(begin.mappings).toHaveLength(5);
  expect(begin.mappings.map((m) => m.accountId)).toEqual(mappedIds);
  // 1 user + 1 profile + 1 connection + 1 connection patch + 5 mapped accounts
  // + 5 account patches + 5 balance snapshots = 19 reads across 13 queries
  // (no upfront workspace accounts scan and no redundant db.get on targetAccountId).
  expect(metrics.documentsRead.used).toBe(19);
  expect(metrics.databaseQueries.used).toBe(13);
  expect(metrics.bytesRead.used).toBeLessThan(20_000);
});

test("zero balances and amounts stay positive zero and malformed amounts increment skippedUnsupported", () => {
  const parsed = parseAccountSet({
    accounts: [
      {
        ...checking,
        id: "card-zero",
        name: "Zero Card 1234",
        balance: "0.00",
        transactions: [
          {
            id: "zero-tx",
            posted: day("2026-09-08"),
            amount: "0.00",
            description: "ZERO ADJUSTMENT",
            pending: false,
          },
          {
            id: "bad-amt",
            posted: day("2026-09-08"),
            amount: "not-a-number",
            description: "MALFORMED",
            pending: false,
          },
          {
            id: "bad-pending",
            posted: day("2026-09-08"),
            amount: "bad",
            description: "PENDING",
            pending: true,
          },
        ],
      },
    ],
  }).accounts[0];
  const account = normalizeSimplefinAccount(parsed, {
    externalAccountId: "card-zero",
    kind: "credit",
  });
  expect(Object.is(account.balanceCents, 0)).toBe(true);
  const normalized = normalizeSimplefinTransactions(
    parsed,
    "2026-09-01",
    "2026-09-30",
  );
  expect(normalized.transactions).toHaveLength(1);
  expect(Object.is(normalized.transactions[0].amountCents, 0)).toBe(true);
  expect(normalized.skippedUnsupported).toBe(1);
});

test("due() excludes never-synced connections with undefined syncedAt", async () => {
  const { t, userId, connectionId: rawConnectionId } = await fixture();
  const connectionId = rawConnectionId!;
  const staleId = await t.run(async (ctx) => {
    const otherUser = await ctx.db.insert("users", {
      email: "stale@example.test",
    });
    return ctx.db.insert("simplefinConnections", {
      userId: otherUser,
      accessUrl: "https://u:p@bridge.simplefin.org/simplefin",
      host: "bridge.simplefin.org",
      status: "connected",
      syncVersion: 0,
      syncedAt: Date.now() - 48 * 60 * 60 * 1000,
      createdAt: 1,
      updatedAt: 1,
    });
  });
  const due = await t.query(internal.simplefinInternal.due, {
    before: Date.now() - 20 * 60 * 60 * 1000,
  });
  expect(due.some((row) => row.userId === userId)).toBe(false);
  const stale = await t.run((ctx) => ctx.db.get(staleId));
  expect(due.some((row) => row.userId === stale!.userId)).toBe(true);
  expect(
    (await t.run((ctx) => ctx.db.get(connectionId)))?.syncedAt,
  ).toBeUndefined();
});

test("bridge remove clears connection IDs on holdings/securities and ingestHoldings replaces prior bridge holdings", async () => {
  const { t, userId, asUser, connectionId: rawConnectionId, importArgs } = await fixture();
  const connectionId = rawConnectionId!;
  const oldConnId = await t.run((ctx) =>
    ctx.db.insert("simplefinConnections", {
      userId,
      provider: "lunchflow",
      accessUrl: "sealed-old",
      host: "lunchflow.app",
      status: "disconnected",
      syncVersion: 0,
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  const accountId = await t.run((ctx) =>
    ctx.db.insert("accounts", {
      userId,
      simplefinConnectionId: oldConnId,
      simplefinAccountId: "acct-checking",
      name: "Brokerage",
      institution: "Fixture Bank",
      mask: "4321",
      kind: "investment",
      subtype: "brokerage",
      balanceCents: 10000,
      currency: "USD",
      hidden: false,
      excludeNetWorth: false,
      closed: false,
      manual: false,
      updatedAt: Date.now(),
    }),
  );
  const oldSecId = await t.run((ctx) =>
    ctx.db.insert("investmentSecurities", {
      userId,
      simplefinConnectionId: oldConnId,
      providerSecurityId: "old-sec",
      name: "Old Fund",
      ticker: "OLD",
      type: "other",
      currency: "USD",
      isCashEquivalent: false,
      closePrice: null,
      closePriceDate: null,
      cusip: null,
      isin: null,
    }),
  );
  await t.run((ctx) =>
    ctx.db.insert("investmentHoldings", {
      userId,
      simplefinConnectionId: oldConnId,
      accountId,
      securityId: oldSecId,
      quantity: 1,
      valueCents: 10000,
      basisCents: null,
      price: 100,
      currency: "USD",
      priceDate: null,
      syncedAt: Date.now(),
    }),
  );
  // Remove the old Lunch Flow connection: holding/security stay but connection ID is cleared.
  await asUser.mutation(api.simplefin.remove, { provider: "lunchflow" });
  expect(
    (await t.run((ctx) => ctx.db.query("investmentHoldings").first()))
      ?.simplefinConnectionId,
  ).toBeUndefined();
  expect(
    (await t.run((ctx) => ctx.db.query("investmentSecurities").first()))
      ?.simplefinConnectionId,
  ).toBeUndefined();

  // Re-attach a stale holding from another bridge connection directly and confirm ingestHoldings clears both.
  const otherConnId = await t.run((ctx) =>
    ctx.db.insert("simplefinConnections", {
      userId,
      provider: "lunchflow",
      accessUrl: "sealed-other",
      host: "lunchflow.app",
      status: "disconnected",
      syncVersion: 0,
      createdAt: 1,
      updatedAt: 1,
    }),
  );
  const otherSecId = await t.run((ctx) =>
    ctx.db.insert("investmentSecurities", {
      userId,
      simplefinConnectionId: otherConnId,
      providerSecurityId: "other-sec",
      name: "Other Fund",
      ticker: "OTH",
      type: "other",
      currency: "USD",
      isCashEquivalent: false,
      closePrice: null,
      closePriceDate: null,
      cusip: null,
      isin: null,
    }),
  );
  await t.run((ctx) =>
    ctx.db.insert("investmentHoldings", {
      userId,
      simplefinConnectionId: otherConnId,
      accountId,
      securityId: otherSecId,
      quantity: 2,
      valueCents: 5000,
      basisCents: null,
      price: 25,
      currency: "USD",
      priceDate: null,
      syncedAt: Date.now(),
    }),
  );
  await asUser.action(api.simplefin.importAccounts, {
    ...importArgs,
    accounts: [
      {
        externalAccountId: "acct-checking",
        targetAccountId: accountId,
        kind: "investment",
      },
    ],
  });
  await t.run((ctx) =>
    ctx.db.patch(connectionId, {
      status: "syncing",
      syncLease: Date.now() + 60_000,
    }),
  );
  const conn = await t.run((ctx) => ctx.db.get(connectionId));
  await t.mutation(internal.simplefinInternal.ingestHoldings, {
    connectionId,
    version: conn!.syncVersion,
    accountId,
    holdings: [
      {
        id: "new-sec",
        symbol: "NEW",
        name: "New Fund",
        quantity: 3,
        valueCents: 15000,
        price: 50,
        currency: "USD",
      },
    ],
  });
  const holdings = await t.run((ctx) =>
    ctx.db.query("investmentHoldings").collect(),
  );
  expect(holdings).toHaveLength(1);
  expect(holdings[0].simplefinConnectionId).toBe(connectionId);
  expect(await t.run((ctx) => ctx.db.get(otherSecId))).toBeNull();
});

test("ingest re-adopts an owned transaction after an intervening Plaid switch", async () => {
  const { t, asUser, connectionId: rawConnectionId, importArgs } = await fixture();
  const connectionId = rawConnectionId!;
  await asUser.action(api.simplefin.importAccounts, importArgs);
  const tx = (await t.run((ctx) => ctx.db.query("transactions").collect())).find(
    (row) => row.simplefinTransactionId === "tx-1",
  )!;
  await t.run((ctx) =>
    ctx.db.patch(tx._id, {
      source: "plaid",
      plaidTransactionId: "plaid-1",
      notes: "Survived round-trip",
    }),
  );
  const conn = await t.run((ctx) => ctx.db.get(connectionId));
  await t.run((ctx) =>
    ctx.db.patch(connectionId, {
      status: "syncing",
      syncLease: Date.now() + 60_000,
    }),
  );
  const result = await t.mutation(internal.simplefinInternal.ingest, {
    connectionId,
    version: conn!.syncVersion,
    accountId: tx.accountId,
    transactions: [
      {
        externalId: "tx-1",
        externalAccountId: "acct-checking",
        date: tx.date,
        amountCents: tx.amountCents,
        name: tx.originalName,
        merchant: "Coffee",
        category: "",
      },
    ],
  });
  expect(result).toEqual({ imported: 0, updated: 1 });
  expect(await t.run((ctx) => ctx.db.get(tx._id))).toMatchObject({
    source: "simplefin",
    notes: "Survived round-trip",
  });
});

test("local validation errors and active sync leases do not flip connection status to error", async () => {
  const { t, asUser, connectionId: rawConnectionId, importArgs } = await fixture();
  const connectionId = rawConnectionId!;
  await asUser.action(api.simplefin.importAccounts, importArgs);
  // 5-year range validation happens before provider try block.
  await expect(
    asUser.action(api.simplefin.importAccounts, {
      ...importArgs,
      fromDate: "2001-01-01",
    }),
  ).rejects.toThrow("five years");
  expect((await t.run((ctx) => ctx.db.get(connectionId)))?.status).toBe(
    "connected",
  );
  // Active syncing lease cannot be overwritten to error by note().
  await t.run((ctx) =>
    ctx.db.patch(connectionId, {
      status: "syncing",
      syncLease: Date.now() + 60_000,
    }),
  );
  await t.mutation(internal.simplefinInternal.note, {
    connectionId,
    error: "Late failure",
    attention: "wait",
  });
  expect((await t.run((ctx) => ctx.db.get(connectionId)))?.status).toBe(
    "syncing",
  );
});

test("partial import keeps omitted account coverage and connection.toDate unadvanced", async () => {
  const { t, asUser, connectionId: rawConnectionId, remote } = await fixture();
  const connectionId = rawConnectionId!;
  remote.accounts.push({
    ...checking,
    id: "acct-savings",
    name: "Savings 9876",
    transactions: [],
  });
  await asUser.action(api.simplefin.importAccounts, {
    fromDate: "2026-09-01",
    accounts: [
      { externalAccountId: "acct-checking", kind: "cash" },
      { externalAccountId: "acct-savings", kind: "cash" },
    ],
  });
  const oldTime = Date.parse("2026-09-01T12:00:00Z");
  await t.run(async (ctx) => {
    const accounts = await ctx.db.query("accounts").collect();
    for (const account of accounts)
      await ctx.db.patch(account._id, { lastSyncedAt: oldTime });
    await ctx.db.patch(connectionId, { toDate: "2026-09-01" });
  });
  await asUser.action(api.simplefin.importAccounts, {
    fromDate: "2026-09-10",
    accounts: [{ externalAccountId: "acct-checking", kind: "cash" }],
  });
  const afterAccounts = await t.run((ctx) => ctx.db.query("accounts").collect());
  const checkingAfter = afterAccounts.find(
    (a) => a.simplefinAccountId === "acct-checking",
  )!;
  const savingsAfter = afterAccounts.find(
    (a) => a.simplefinAccountId === "acct-savings",
  )!;
  expect(checkingAfter.lastSyncedAt).toBeGreaterThan(oldTime);
  expect(savingsAfter.lastSyncedAt).toBe(oldTime);
  expect((await t.run((ctx) => ctx.db.get(connectionId)))?.toDate).toBe(
    "2026-09-01",
  );
});

test("begin enforces the cumulative 25-account limit per connection", async () => {
  const { t, userId, connectionId: rawConnectionId } = await fixture();
  const connectionId = rawConnectionId!;
  await t.run(async (ctx) => {
    for (let i = 0; i < 25; i++)
      await ctx.db.insert("accounts", {
        userId,
        simplefinConnectionId: connectionId,
        simplefinAccountId: `acct-${i}`,
        name: `Account ${i}`,
        institution: "Fixture Bank",
        mask: String(1000 + i),
        kind: "cash",
        subtype: "checking",
        balanceCents: 1000,
        currency: "USD",
        hidden: false,
        excludeNetWorth: false,
        closed: false,
        manual: false,
        updatedAt: Date.now(),
      });
  });
  await expect(
    t.mutation(internal.simplefinInternal.begin, {
      userId,
      reconnect: false,
      expectedVersion: 0,
      accounts: [
        {
          selection: { externalAccountId: "acct-25", kind: "cash" },
          account: {
            externalId: "acct-25",
            name: "Account 25",
            institution: "Fixture Bank",
            mask: "1025",
            kind: "cash",
            subtype: "checking",
            balanceCents: 1000,
            currency: "USD",
          },
          fromDate: "2026-09-01",
        },
      ],
    }),
  ).rejects.toThrow("up to 25 mapped accounts");
});
