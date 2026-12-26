/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import type { Id } from "./_generated/dataModel";
import { executeAgentWrite } from "./lib/agentExecution";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import {
  changeMerchantCount,
  flushMerchantCountDeltas,
  type MerchantCountDeltas,
} from "./lib/transactions";
import { mergePaymentStatus } from "./lib/recurringPayments";
const modules = import.meta.glob("./**/*.ts");
async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { name: "Fictional QA" });
    const other = await ctx.db.insert("users", {
      name: "Other fictional owner",
    });
    await ctx.db.insert("profiles", {
      userId,
      name: "Fictional QA",
      demo: false,
      reviewNew: true,
      allowPending: true,
      widgets: [],
    });
    const accountId = await ctx.db.insert("accounts", {
      userId,
      name: "Fictional checking",
      institution: "Sample",
      mask: "0000",
      kind: "cash",
      subtype: "checking",
      balanceCents: 100000,
      currency: "USD",
      hidden: false,
      excludeNetWorth: false,
      closed: false,
      manual: true,
      updatedAt: 0,
    });
    const groupId = await ctx.db.insert("groups", {
      userId,
      name: "Expenses",
      kind: "expense",
      order: 0,
    });
    const categoryId = await ctx.db.insert("categories", {
      userId,
      groupId,
      name: "Subscriptions",
      emoji: "S",
      enabled: true,
      order: 0,
    });
    const merchantId = await ctx.db.insert("merchants", {
      userId,
      name: "Fictional subscription",
      normalizedName: "fictional subscription",
      color: "#123456",
      transactionCount: 0,
    });
    const tagA = await ctx.db.insert("tags", {
      userId,
      name: "A",
      color: "#123456",
      order: 0,
    });
    const tagB = await ctx.db.insert("tags", {
      userId,
      name: "B",
      color: "#123456",
      order: 1,
    });
    const foreignTag = await ctx.db.insert("tags", {
      userId: other,
      name: "Private",
      color: "#123456",
      order: 0,
    });
    return {
      userId,
      other,
      accountId,
      categoryId,
      merchantId,
      tagA,
      tagB,
      foreignTag,
    };
  });
  const alice = t.withIdentity({ subject: ids.userId }),
    bob = t.withIdentity({ subject: ids.other });
  const fields = {
    accountId: ids.accountId,
    categoryId: ids.categoryId,
    merchantId: ids.merchantId,
    date: "2026-09-10",
    amountCents: 500,
    originalName: "FICTIONAL SUBSCRIPTION",
    notes: "original",
    tagIds: [ids.tagA],
    hidden: false,
    reviewed: false,
    pending: false,
    splits: [],
  };
  const create = (patch: Partial<typeof fields> = {}) =>
    alice.mutation(api.transactions.create, { ...fields, ...patch });
  const schedule = (patch = {}) =>
    alice.mutation(api.recurring.save, {
      accountId: ids.accountId,
      categoryId: ids.categoryId,
      merchantId: ids.merchantId,
      amountCents: 500,
      amountToleranceCents: 10,
      nextDate: "2026-09-10",
      frequency: "monthly",
      active: true,
      source: "manual",
      note: "",
      ...patch,
    });
  const matches = () =>
    alice.query(api.recurring.automaticPayments, {
      from: "2026-09-01",
      to: "2026-09-30",
    });
  return { t, alice, bob, ...ids, fields, create, schedule, matches };
}
test("posted matches update automatically, manual unpaid wins, and edits reverse matches", async () => {
  const f = await fixture();
  const recurringId = await f.schedule();
  const id = await f.create({ date: "2026-09-12" });
  expect(await f.matches()).toEqual([
    { recurringId, date: "2026-09-10", paid: true, transactionId: id },
  ]);
  await f.alice.mutation(api.recurring.setPaid, {
    recurringId,
    date: "2026-09-10",
    paid: false,
  });
  const manual = await f.alice.query(api.recurring.payments, {
    from: "2026-09-01",
    to: "2026-09-30",
    paginationOpts: { numItems: 100, cursor: null },
  });
  expect(mergePaymentStatus(await f.matches(), manual.page)).toMatchObject([
    { paid: false },
  ]);
  await f.alice.mutation(api.transactions.update, {
    id,
    patch: { hidden: true },
  });
  expect(await f.matches()).toEqual([]);
  await f.alice.mutation(api.transactions.update, {
    id,
    patch: { hidden: false, amountCents: 900 },
  });
  expect(await f.matches()).toEqual([]);
  await f.alice.mutation(api.transactions.update, {
    id,
    patch: { amountCents: 500, pending: true },
  });
  expect(await f.matches()).toEqual([]);
  await f.alice.mutation(api.transactions.update, {
    id,
    patch: { pending: false },
  });
  expect(await f.matches()).toHaveLength(1);
  await f.t.run((ctx) => ctx.db.patch(id, { removedFromBank: true }));
  expect(await f.matches()).toEqual([]);
});
test("ambiguous charges or schedules do not pay either occurrence; owners are isolated", async () => {
  const f = await fixture();
  await f.schedule();
  await f.create();
  const duplicate = await f.create({ date: "2026-09-11" });
  expect(await f.matches()).toEqual([]);
  await f.alice.mutation(api.transactions.remove, { id: duplicate });
  expect(await f.matches()).toHaveLength(1);
  await f.schedule({ name: "Second subscription" });
  expect(await f.matches()).toEqual([]);
  expect(
    await f.bob.query(api.recurring.automaticPayments, {
      from: "2026-09-01",
      to: "2026-09-30",
    }),
  ).toEqual([]);
  await expect(
    f.t.query(api.recurring.automaticPayments, {
      from: "2026-09-01",
      to: "2026-09-30",
    }),
  ).rejects.toThrow("sign in");
});
test("bulk tags preserve each row, validate foreign IDs atomically, and schedules deduplicate", async () => {
  const f = await fixture();
  const a = await f.create(),
    b = await f.create({ tagIds: [], date: "2026-10-10" });
  await f.alice.mutation(api.transactions.bulkUpdate, {
    ids: [a, b],
    patch: { notes: "Shared note", hidden: true },
    tagChange: { mode: "add", ids: [f.tagB] },
  });
  expect((await f.t.run((ctx) => ctx.db.get(a)))?.tagIds).toEqual([
    f.tagA,
    f.tagB,
  ]);
  expect((await f.t.run((ctx) => ctx.db.get(b)))?.tagIds).toEqual([f.tagB]);
  await expect(
    f.alice.mutation(api.transactions.bulkUpdate, {
      ids: [a, b],
      patch: { notes: "Must roll back" },
      tagChange: { mode: "remove", ids: [f.foreignTag] },
    }),
  ).rejects.toThrow("unavailable");
  expect((await f.t.run((ctx) => ctx.db.get(a)))?.notes).toBe("Shared note");
  await f.alice.mutation(api.transactions.bulkUpdate, {
    ids: [a, b],
    patch: { hidden: false },
    recurringFrequency: "monthly",
  });
  expect(
    await f.t.run((ctx) => ctx.db.query("recurring").collect()),
  ).toHaveLength(1);
});
test("bulk deletion and bank date protection are atomic", async () => {
  const f = await fixture();
  const a = await f.create(),
    b = await f.create();
  await f.t.run((ctx) => ctx.db.patch(b, { source: "plaid" }));
  await expect(
    f.alice.mutation(api.transactions.bulkRemove, { ids: [a, b] }),
  ).rejects.toThrow("Hide a bank");
  expect(await f.t.run((ctx) => ctx.db.get(a))).not.toBeNull();
  await expect(
    f.alice.mutation(api.transactions.bulkUpdate, {
      ids: [a, b],
      patch: { date: "2026-09-15" },
    }),
  ).rejects.toThrow("Bank amounts");
  expect((await f.t.run((ctx) => ctx.db.get(a)))?.date).toBe("2026-09-10");
  await expect(
    f.bob.mutation(api.transactions.bulkRemove, { ids: [a] }),
  ).rejects.toThrow("unavailable");
  await f.alice.mutation(api.transactions.bulkRemove, { ids: [a, a] });
  expect(await f.t.run((ctx) => ctx.db.get(a))).toBeNull();
});

test("bulk schedules and rule matching reuse reads across repeated transactions", async () => {
  const f = await fixture();
  const ids: Id<"transactions">[] = [];
  for (let i = 0; i < 20; i++) ids.push(await f.create({ tagIds: [] }));
  // Inactive schedules count toward the cap but cannot match the batch.
  await f.t.run(async (ctx) => {
    for (let i = 0; i < 499; i++)
      await ctx.db.insert("recurring", {
        userId: f.userId,
        accountId: f.accountId,
        categoryId: f.categoryId,
        merchantId: f.merchantId,
        amountCents: 500,
        amountToleranceCents: 10,
        nextDate: "2026-09-10",
        frequency: "monthly",
        active: false,
        source: "manual",
        note: "",
      });
  });
  await f.alice.run(async (ctx) => {
    expect(
      await ctx.runMutation(api.transactions.bulkUpdate, {
        ids,
        patch: {},
        recurringFrequency: "monthly",
      }),
    ).toBe(ids.length);
    const metrics = await ctx.meta.getTransactionMetrics();
    expect(metrics.documentsRead.used).toBeLessThanOrEqual(
      499 + 7 * ids.length,
    );
  });
  const schedules = await f.t.run((ctx) => ctx.db.query("recurring").collect());
  expect(schedules).toHaveLength(500);
  expect(schedules.filter((s) => s.active)).toHaveLength(1);
  await expect(
    f.alice.mutation(api.transactions.bulkUpdate, {
      ids: [ids[0]],
      patch: {},
      recurringFrequency: "weekly",
    }),
  ).rejects.toThrow("500 recurring schedules");

  const rule = {
    name: "Review subscriptions",
    enabled: true,
    order: 0,
    match: "all" as const,
    conditions: [
      {
        field: "merchant" as const,
        operator: "contains" as const,
        value: "subscription",
      },
    ],
    actions: { reviewed: true },
  };
  const id = await f.alice.mutation(api.settings.saveRule, rule);
  const paginationOpts = { cursor: null, numItems: 100 };
  await f.alice.run(async (ctx) => {
    const preview = await ctx.runQuery(api.settings.previewRule, {
      ...rule,
      paginationOpts,
    });
    const metrics = await ctx.meta.getTransactionMetrics();
    expect(metrics.documentsRead.used).toBeLessThanOrEqual(ids.length + 1);
    expect(new Set(preview.page.map((tx) => tx._id))).toEqual(new Set(ids));
  });
  await f.alice.run(async (ctx) => {
    const result = await ctx.runMutation(api.settings.applyRule, {
      id,
      paginationOpts,
    });
    const metrics = await ctx.meta.getTransactionMetrics();
    expect(metrics.documentsRead.used).toBeLessThanOrEqual(
      1 + 6 * ids.length + 1,
    );
    expect(result.updated).toBe(ids.length);
  });
});

test("transaction creation caches verified reads without skipping input or rule checks", async () => {
  const f = await fixture();
  const extra = await f.t.run(async (ctx) => {
    const group = (await ctx.db.query("groups").collect()).find(
      (g) => g.userId === f.userId,
    )!;
    const splitCategoryId = await ctx.db.insert("categories", {
      userId: f.userId,
      groupId: group._id,
      name: "Utilities",
      emoji: "U",
      enabled: true,
      order: 1,
    });
    const rewrittenCategoryId = await ctx.db.insert("categories", {
      userId: f.userId,
      groupId: group._id,
      name: "Software",
      emoji: "W",
      enabled: true,
      order: 2,
    });
    const rewrittenMerchantId = await ctx.db.insert("merchants", {
      userId: f.userId,
      name: "Rewritten vendor",
      normalizedName: "rewritten vendor",
      color: "#654321",
      transactionCount: 0,
    });
    const foreignGroupId = await ctx.db.insert("groups", {
      userId: f.other,
      name: "Other expenses",
      kind: "expense",
      order: 0,
    });
    const foreignCategoryId = await ctx.db.insert("categories", {
      userId: f.other,
      groupId: foreignGroupId,
      name: "Private category",
      emoji: "P",
      enabled: true,
      order: 0,
    });
    const foreignMerchantId = await ctx.db.insert("merchants", {
      userId: f.other,
      name: "Private vendor",
      normalizedName: "private vendor",
      color: "#111111",
      transactionCount: 0,
    });
    return {
      splitCategoryId,
      rewrittenCategoryId,
      rewrittenMerchantId,
      foreignCategoryId,
      foreignMerchantId,
    };
  });

  const ruleId = await f.alice.mutation(api.settings.saveRule, {
    name: "Reclassify subscription",
    enabled: true,
    order: 0,
    match: "all",
    conditions: [
      { field: "merchant", operator: "contains", value: "subscription" },
    ],
    actions: {
      categoryId: extra.rewrittenCategoryId,
      merchantId: extra.rewrittenMerchantId,
    },
  });

  // Invalid original input must still fail even though the rule would overwrite it.
  await expect(
    f.create({ categoryId: extra.foreignCategoryId }),
  ).rejects.toThrow("unavailable");
  expect(
    await f.t.run((ctx) => ctx.db.query("transactions").collect()),
  ).toHaveLength(0);

  // Rule-assigned merchant/category are validated once, searchText uses the new
  // merchant name, and unchanged references (including repeated split category)
  // are not re-read on the second validation pass.
  const richFields = {
    accountId: f.accountId,
    categoryId: f.categoryId,
    merchantId: f.merchantId,
    date: "2026-09-10",
    amountCents: 500,
    originalName: "FICTIONAL SUBSCRIPTION",
    notes: "original",
    tagIds: [f.tagA, f.tagB],
    hidden: false,
    reviewed: false,
    pending: false,
    splits: [
      { categoryId: f.categoryId, amountCents: 300 },
      { categoryId: extra.splitCategoryId, amountCents: 200 },
    ],
  };
  let rewrittenTxId!: Id<"transactions">;
  await f.alice.run(async (ctx) => {
    rewrittenTxId = await ctx.runMutation(api.transactions.create, richFields);
    const metrics = await ctx.meta.getTransactionMetrics();
    expect(metrics.documentsRead.used).toBeLessThanOrEqual(11);
  });
  const rewrittenTx = await f.t.run((ctx) => ctx.db.get(rewrittenTxId));
  expect(rewrittenTx?.categoryId).toBe(extra.rewrittenCategoryId);
  expect(rewrittenTx?.merchantId).toBe(extra.rewrittenMerchantId);
  expect(rewrittenTx?.searchText).toContain("rewritten vendor");

  // When a rule changes only non-reference fields, no reference is read twice.
  await f.alice.mutation(api.settings.saveRule, {
    id: ruleId,
    name: "Review subscription",
    enabled: true,
    order: 0,
    match: "all",
    conditions: [
      { field: "merchant", operator: "contains", value: "subscription" },
    ],
    actions: { reviewed: true },
  });
  await f.alice.run(async (ctx) => {
    await ctx.runMutation(api.transactions.create, richFields);
    const metrics = await ctx.meta.getTransactionMetrics();
    expect(metrics.documentsRead.used).toBeLessThanOrEqual(9);
  });

  // Rule output introducing unowned references must still be rejected.
  await f.t.run((ctx) =>
    ctx.db.patch(ruleId, { actions: { categoryId: extra.foreignCategoryId } }),
  );
  await expect(f.create()).rejects.toThrow("unavailable");

  await f.t.run((ctx) =>
    ctx.db.patch(ruleId, { actions: { merchantId: extra.foreignMerchantId } }),
  );
  await expect(f.create()).rejects.toThrow("unavailable");
});

test("tag deletion catches backdated inserts and edits during verification", async () => {
  const f = await fixture();
  const first = await f.create();
  await f.t.run(async (ctx) => {
    for (let i = 0; i < 100; i++)
      await ctx.db.insert("transactions", {
        ...f.fields,
        userId: f.userId,
        source: "manual",
        editedFields: [],
        searchText: "",
        updatedAt: 0,
        referenceCommit: ctx.db.vars.commitTs,
      });
  });
  const rule = await f.alice.mutation(api.settings.saveRule, {
    name: "Apply tags",
    enabled: true,
    order: 0,
    match: "all",
    conditions: [
      { field: "statement", operator: "contains", value: "FICTIONAL" },
    ],
    actions: { tagIds: [f.tagA, f.tagB] },
  });
  const remove = (cursor: string | null) =>
    f.alice.mutation(api.settings.deleteTag, { id: f.tagA, cursor });
  const page = await remove(null);
  expect(page.done).toBe(false);
  const late = await f.create({ date: "2025-01-01" });
  const restart = await remove(page.cursor);
  expect(restart).toEqual({ done: false, cursor: "" });
  expect(await f.t.run((ctx) => ctx.db.get(f.tagA))).not.toBeNull();
  expect((await f.t.run((ctx) => ctx.db.get(late)))?.tagIds).toEqual([
    f.tagA,
    f.tagB,
  ]);
  expect((await f.t.run((ctx) => ctx.db.get(rule)))?.actions.tagIds).toEqual([
    f.tagB,
  ]);

  const verify = await remove(restart.cursor);
  expect(verify.done).toBe(false);
  await f.alice.mutation(api.transactions.update, {
    id: first,
    patch: { tagIds: [f.tagA, f.tagB] },
  });
  expect((await remove(verify.cursor)).done).toBe(true);
  expect(await f.t.run((ctx) => ctx.db.get(f.tagA))).toBeNull();
  for (const id of [first, late])
    expect((await f.t.run((ctx) => ctx.db.get(id)))?.tagIds).toEqual([f.tagB]);
});

test("a fresh tag deletion restarts stale verification and an empty string resumes it", async () => {
  const f = await fixture();
  const first = await f.create();
  await f.alice.mutation(api.transactions.importCsv, {
    batchId: "verification",
    rows: Array.from({ length: 100 }, (_, i) => ({
      ...f.fields,
      key: String(i),
    })),
  });
  const id = f.tagA;
  await f.t.run((ctx) => ctx.db.patch(id, { verificationCursor: "obsolete" }));

  const page = await f.alice.mutation(api.settings.deleteTag, {
    id,
    cursor: null,
  });
  expect(page.done).toBe(false);
  expect((await f.t.run((ctx) => ctx.db.get(first)))?.tagIds).toEqual([]);
  expect((await f.t.run((ctx) => ctx.db.get(id)))?.verificationCursor).toBe(
    page.cursor,
  );

  const last = await f.alice.mutation(api.settings.deleteTag, {
    id,
    cursor: "",
  });
  expect(last.done).toBe(true);
  expect(await f.t.run((ctx) => ctx.db.get(id))).toBeNull();
});

test("investment cleanup keeps a merchant used only by withdrawn bank history", async () => {
  const f = await fixture();
  const empty = await f.alice.mutation(api.settings.saveMerchant, {
    name: "Only trades",
    color: "#123456",
  });
  const trade = await f.create();
  const otherTrade = await f.create({ merchantId: empty });
  const withdrawn = await f.t.run(async (ctx) => {
    const account = (await ctx.db.get(f.accountId))!;
    const { _id, _creationTime, ...fields } = account;
    const accountId = await ctx.db.insert("accounts", {
      ...fields,
      kind: "investment",
    });
    for (const id of [trade, otherTrade])
      await ctx.db.patch(id, { accountId, source: "plaid" });
    return ctx.db.insert("transactions", {
      ...f.fields,
      userId: f.userId,
      source: "plaid",
      removedFromBank: true,
      editedFields: [],
      updatedAt: 0,
      searchText: "",
    });
  });
  expect(
    await f.alice.mutation(api.transactions.removeInvestmentActivity, {}),
  ).toMatchObject({ removed: 2 });
  expect(await f.t.run((ctx) => ctx.db.get(withdrawn))).toMatchObject({
    merchantId: f.merchantId,
  });
  expect(await f.t.run((ctx) => ctx.db.get(f.merchantId))).toMatchObject({
    transactionCount: 0,
  });
  expect(await f.t.run((ctx) => ctx.db.get(empty))).toBeNull();
});

test("batch merchant counts settle before investment cleanup prunes empty merchants", async () => {
  const f = await fixture();
  const a = f.merchantId;
  const b = await f.t.run((ctx) =>
    ctx.db.insert("merchants", {
      userId: f.userId,
      name: "Market",
      normalizedName: "market",
      color: "#123456",
      transactionCount: 0,
    }),
  );
  const counts = () =>
    f.t.run(async (ctx) => [
      (await ctx.db.get(a))?.transactionCount ?? null,
      (await ctx.db.get(b))?.transactionCount ?? null,
    ]);
  await f.alice.mutation(api.transactions.importCsv, {
    batchId: "qa",
    rows: [a, a, a, b, b, b].map((merchantId, i) => ({
      ...f.fields,
      key: String(i),
      merchantId,
      amountCents: 500 + i,
    })),
  });
  expect(await counts()).toEqual([3, 3]);
  const ids = await f.t.run(async (ctx) =>
    (await ctx.db.query("transactions").collect())
      .sort((x, y) => x.amountCents - y.amountCents)
      .map((tx) => tx._id),
  );
  await f.alice.mutation(api.transactions.bulkUpdate, {
    ids: [ids[0], ids[3]],
    patch: { merchantId: b },
  });
  expect(await counts()).toEqual([2, 4]);
  await f.alice.mutation(api.transactions.bulkRemove, {
    ids: [ids[0], ids[1], ids[3]],
  });
  expect(await counts()).toEqual([1, 2]);

  await f.t.run(async (ctx) => {
    // A bulk patch has one destination, so exercise opposing moves directly.
    const deltas: MerchantCountDeltas = new Map();
    await changeMerchantCount(ctx, a, b, deltas);
    await changeMerchantCount(ctx, b, a, deltas);
    const before = await ctx.meta.getTransactionMetrics();
    await flushMerchantCountDeltas(ctx, deltas);
    expect((await ctx.meta.getTransactionMetrics()).documentsWritten.used).toBe(
      before.documentsWritten.used,
    );
    await ctx.db.patch(f.accountId, { kind: "investment" });
    for (const id of [ids[2], ids[4]])
      await ctx.db.patch(id, { source: "plaid" });
  });
  expect(await counts()).toEqual([1, 2]);
  await f.alice.mutation(api.transactions.removeInvestmentActivity, {});
  expect(await counts()).toEqual([null, 1]);

  // A stale low count must never become negative.
  await f.t.run((ctx) => ctx.db.patch(b, { transactionCount: 0 }));
  await f.alice.mutation(api.transactions.bulkRemove, { ids: [ids[5]] });
  expect(await counts()).toEqual([null, 0]);
});

test("bulk edits and mapped import rules reject foreign tags after warming the cache", async () => {
  const f = await fixture();
  const ids = [await f.create(), await f.create()];
  await f.t.run((ctx) => ctx.db.patch(ids[1], { tagIds: [f.foreignTag] }));
  await expect(
    f.alice.mutation(api.transactions.bulkUpdate, {
      ids,
      patch: { reviewed: true },
      tagChange: { mode: "add", ids: [f.tagB] },
    }),
  ).rejects.toThrow("unavailable");
  expect(await f.t.run((ctx) => ctx.db.get(ids[0]))).toMatchObject({
    reviewed: false,
    tagIds: [f.tagA],
  });

  await f.t.run((ctx) =>
    ctx.db.insert("rules", {
      userId: f.userId,
      name: "Second only",
      enabled: true,
      order: 0,
      match: "all",
      conditions: [
        { field: "statement", operator: "contains", value: "SECOND" },
      ],
      actions: { tagIds: [f.foreignTag] },
    }),
  );
  await expect(
    f.alice.mutation(api.transactions.importMapped, {
      rows: ["FIRST", "SECOND"].map((originalName, i) => ({
        key: String(i).repeat(64),
        accountId: f.accountId,
        categoryId: f.categoryId,
        merchantName: "Shared",
        date: f.fields.date,
        amountCents: 900 + i,
        originalName,
        notes: "",
        tags: ["A"],
      })),
    }),
  ).rejects.toThrow("unavailable");
  expect(
    await f.t.run((ctx) => ctx.db.query("transactions").collect()),
  ).toHaveLength(2);
});

async function merchantBatch() {
  const f = await fixture();
  const targetId = await f.t.run((ctx) =>
    ctx.db.insert("merchants", {
      userId: f.userId,
      name: "New vendor",
      normalizedName: "new vendor",
      color: "#123456",
      transactionCount: 0,
    }),
  );
  const ids: Id<"transactions">[] = [];
  for (let i = 0; i < 20; i++)
    ids.push(await f.create({ originalName: "Purchase" }));
  return { ...f, targetId, ids };
}

test("assistant edits share references and preserve snapshots, attribution and counts", async () => {
  const f = await merchantBatch();
  await f.t.run((ctx) =>
    ctx.db.patch(f.accountId, { logoUrl: "x".repeat(150_000) }),
  );
  await f.t.run(async (ctx) => {
    const result = await executeAgentWrite(
      { ...ctx, userId: f.userId, agent: { name: "Test assistant" } },
      "update_transactions",
      {
        ids: f.ids,
        patch: { merchantId: f.targetId },
        tagChange: { mode: "add", tagIds: [f.tagB] },
      },
    );
    const m = await ctx.meta.getTransactionMetrics();
    expect(m.documentsRead.used).toBeLessThanOrEqual(49);
    expect(m.bytesRead.used).toBeLessThan(200_000);
    expect(m.documentsWritten.used).toBeLessThanOrEqual(42);
    expect(result).toEqual({
      updated: 20,
      atomic: true,
      changed: ["merchantId", "tagIds"],
      rows: f.ids.map((id) => ({
        id,
        before: { merchantId: f.merchantId, tagIds: [f.tagA] },
        after: { merchantId: f.targetId, tagIds: [f.tagA, f.tagB] },
      })),
    });
    expect((await ctx.db.get(f.merchantId))?.transactionCount).toBe(0);
    expect((await ctx.db.get(f.targetId))?.transactionCount).toBe(20);
    const activity = await ctx.db.query("activity").collect();
    expect(
      new Set(
        activity
          .filter((a) => a.actor === "Test assistant")
          .map((a) => a.transactionId),
      ),
    ).toEqual(new Set(f.ids));
  });
});

test("merchant merge and reindex reuse the page's merchant for search", async () => {
  const f = await merchantBatch();
  await f.alice.run(async (ctx) => {
    await ctx.runMutation(api.settings.mergeMerchants, {
      sourceId: f.merchantId,
      targetId: f.targetId,
    });
    const m = await ctx.meta.getTransactionMetrics();
    expect(m.documentsRead.used).toBeLessThanOrEqual(45);
    for (const id of f.ids)
      expect((await ctx.db.get(id))?.searchText).toContain("new vendor");
    await ctx.db.patch(f.targetId, { name: "Renamed shop" });
  });
  await f.t.run(async (ctx) => {
    await ctx.runMutation(internal.settings.reindexMerchant, {
      userId: f.userId,
      merchantId: f.targetId,
      cursor: null,
    });
    const m = await ctx.meta.getTransactionMetrics();
    expect(m.documentsRead.used).toBeLessThanOrEqual(41);
    for (const id of f.ids) {
      const row = await ctx.db.get(id);
      expect(row?.searchText).toContain("renamed shop");
      expect(row?.searchText).not.toContain("new vendor");
    }
  });
});

test("rule preview and apply skip unneeded merchant reads and preview supports 500-row pages", async () => {
  const f = await fixture();
  const { merchantIds, txIds } = await f.t.run(async (ctx) => {
    const merchantIds: Id<"merchants">[] = [];
    for (let i = 0; i < 30; i++) {
      merchantIds.push(
        await ctx.db.insert("merchants", {
          userId: f.userId,
          name: `Shop ${i}`,
          normalizedName: `shop ${i}`,
          color: "#123456",
          transactionCount: 0,
        }),
      );
    }
    const txIds: Id<"transactions">[] = [];
    for (let i = 0; i < 60; i++) {
      const m = i % merchantIds.length;
      const day = String((i % 28) + 1).padStart(2, "0");
      txIds.push(
        await ctx.db.insert("transactions", {
          userId: f.userId,
          accountId: f.accountId,
          categoryId: f.categoryId,
          merchantId: merchantIds[m],
          date: `2026-09-${day}`,
          amountCents: 1000 + i,
          originalName: i < 2 ? `TARGET ENTRY ${i}` : `OTHER ENTRY ${i}`,
          notes: "",
          tagIds: [],
          hidden: false,
          reviewed: false,
          pending: false,
          splits: [],
          source: "manual",
          updatedAt: 0,
          editedFields: [],
          searchText: `shop ${m} entry ${i}`,
        }),
      );
    }
    return { merchantIds, txIds };
  });

  // 1. Non-merchant rule skips merchant reads in preview and on non-matching rows in apply.
  const statementRule = {
    name: "Statement only",
    enabled: true,
    order: 0,
    match: "all" as const,
    conditions: [
      {
        field: "statement" as const,
        operator: "contains" as const,
        value: "TARGET ENTRY",
      },
    ],
    actions: { reviewed: true },
  };
  const statementRuleId = await f.alice.mutation(
    api.settings.saveRule,
    statementRule,
  );
  await f.alice.run(async (ctx) => {
    const preview = await ctx.runQuery(api.settings.previewRule, {
      ...statementRule,
      paginationOpts: { cursor: null, numItems: 500 },
    });
    const m = await ctx.meta.getTransactionMetrics();
    expect(preview.isDone).toBe(true);
    expect(new Set(preview.page.map((tx) => tx._id))).toEqual(
      new Set([txIds[0], txIds[1]]),
    );
    // 60 transactions, 0 merchant lookups.
    expect(m.documentsRead.used).toBe(60);
  });
  await f.alice.run(async (ctx) => {
    const applied = await ctx.runMutation(api.settings.applyRule, {
      id: statementRuleId,
      paginationOpts: { cursor: null, numItems: 100 },
    });
    const m = await ctx.meta.getTransactionMetrics();
    expect(applied).toMatchObject({ updated: 2, isDone: true });
    // 1 rule + 60 transactions + 2 matching merchants + 1 account + 1 category
    // + 2 patched rows = 67 (0 merchant reads for the 58 non-matching rows
    // across 28 other merchants).
    expect(m.documentsRead.used).toBeLessThanOrEqual(67);
  });

  // 2. match: "all" with ONLY merchant conditions still matches (guards against
  // passing an empty non-merchant subset to matchesRule).
  const merchantOnlyRule = {
    name: "Merchant only",
    enabled: true,
    order: 1,
    match: "all" as const,
    conditions: [
      {
        field: "merchant" as const,
        operator: "equals" as const,
        value: "Shop 0",
      },
    ],
    actions: { hidden: true },
  };
  await f.alice.run(async (ctx) => {
    const preview = await ctx.runQuery(api.settings.previewRule, {
      ...merchantOnlyRule,
      paginationOpts: { cursor: null, numItems: 500 },
    });
    expect(new Set(preview.page.map((tx) => tx._id))).toEqual(
      new Set([txIds[0], txIds[30]]),
    );
  });

  // 3. match: "all" with non-merchant + merchant skips merchant reads when
  // non-merchant fails, and matches when both pass.
  const combinedAllRule = {
    name: "Combined all",
    enabled: true,
    order: 2,
    match: "all" as const,
    conditions: [
      {
        field: "statement" as const,
        operator: "contains" as const,
        value: "TARGET ENTRY",
      },
      {
        field: "merchant" as const,
        operator: "equals" as const,
        value: "Shop 0",
      },
    ],
    actions: { hidden: true },
  };
  const combinedAllId = await f.alice.mutation(
    api.settings.saveRule,
    combinedAllRule,
  );
  await f.alice.run(async (ctx) => {
    const preview = await ctx.runQuery(api.settings.previewRule, {
      ...combinedAllRule,
      paginationOpts: { cursor: null, numItems: 500 },
    });
    const m = await ctx.meta.getTransactionMetrics();
    expect(preview.page.map((tx) => tx._id)).toEqual([txIds[0]]);
    // 60 transactions + only 2 merchant reads (txIds[0] & txIds[1] passed statement).
    expect(m.documentsRead.used).toBe(62);
  });
  await f.alice.run(async (ctx) => {
    const applied = await ctx.runMutation(api.settings.applyRule, {
      id: combinedAllId,
      paginationOpts: { cursor: null, numItems: 100 },
    });
    const m = await ctx.meta.getTransactionMetrics();
    expect(applied).toMatchObject({ updated: 1, isDone: true });
    // 1 rule + 60 transactions + 2 merchant checks + 1 account + 1 category
    // + 1 patched row = 66.
    expect(m.documentsRead.used).toBeLessThanOrEqual(66);
  });

  // 4. match: "any" with non-merchant + merchant skips merchant read when
  // non-merchant passes, and falls back to merchant check when non-merchant fails.
  const combinedAnyRule = {
    name: "Combined any",
    enabled: true,
    order: 3,
    match: "any" as const,
    conditions: [
      {
        field: "statement" as const,
        operator: "contains" as const,
        value: "OTHER ENTRY",
      },
      {
        field: "merchant" as const,
        operator: "equals" as const,
        value: "Shop 0",
      },
    ],
    actions: { hidden: false },
  };
  await f.alice.run(async (ctx) => {
    const preview = await ctx.runQuery(api.settings.previewRule, {
      ...combinedAnyRule,
      paginationOpts: { cursor: null, numItems: 500 },
    });
    const m = await ctx.meta.getTransactionMetrics();
    // All 58 OTHER ENTRY rows match via statement without merchant reads;
    // txIds[0] (Shop 0) and txIds[1] (Shop 1) fall back to merchant reads,
    // with txIds[0] matching Shop 0 -> 59 matches total and only 2 merchant reads.
    expect(preview.page).toHaveLength(59);
    expect(preview.page.some((tx) => tx._id === txIds[0])).toBe(true);
    expect(preview.page.some((tx) => tx._id === txIds[1])).toBe(false);
    expect(m.documentsRead.used).toBe(62);
  });

  // 5. previewRule accepts 500-row pages (and rejects > 500); applyRule keeps 100-row cap.
  await f.t.run(async (ctx) => {
    for (let i = 60; i < 500; i++) {
      await ctx.db.insert("transactions", {
        userId: f.userId,
        accountId: f.accountId,
        categoryId: f.categoryId,
        merchantId: merchantIds[i % merchantIds.length],
        date: "2026-08-15",
        amountCents: 2000 + i,
        originalName: `BULK ENTRY ${i}`,
        notes: "",
        tagIds: [],
        hidden: false,
        reviewed: false,
        pending: false,
        splits: [],
        source: "manual",
        updatedAt: 0,
        editedFields: [],
        searchText: `bulk entry ${i}`,
      });
    }
  });
  await f.alice.run(async (ctx) => {
    const preview = await ctx.runQuery(api.settings.previewRule, {
      ...statementRule,
      paginationOpts: { cursor: null, numItems: 500 },
    });
    const m = await ctx.meta.getTransactionMetrics();
    expect(preview.isDone).toBe(true);
    expect(preview.page).toHaveLength(2);
    expect(m.documentsRead.used).toBe(500);
  });
  await expect(
    f.alice.query(api.settings.previewRule, {
      ...statementRule,
      paginationOpts: { cursor: null, numItems: 501 },
    }),
  ).rejects.toThrow("Preview at most 500");
  await expect(
    f.alice.mutation(api.settings.applyRule, {
      id: statementRuleId,
      paginationOpts: { cursor: null, numItems: 101 },
    }),
  ).rejects.toThrow("Apply to at most 100");
});

test("account source filters read only matching transactions for list and summary", async () => {
  const f = await fixture();
  const csvIds = await f.t.run(async (ctx) => {
    const ids: Id<"transactions">[] = [];
    // Fill the filtered page scan limit so scanning all sources would
    // leave the page incomplete even though the ten CSV rows fit.
    const plaidCount = 2000;
    for (let i = 0; i < plaidCount + 10; i++) {
      const source = i < plaidCount ? "plaid" : "csv";
      const id = await ctx.db.insert("transactions", {
        ...f.fields,
        userId: f.userId,
        source,
        date: `2026-09-${10 + (i % 10)}`,
        updatedAt: 0,
        editedFields: [],
        searchText: "fictional subscription",
      });
      if (source === "csv") ids.push(id);
    }
    return ids;
  });

  for (const source of ["csv", "unknown"]) {
    const args = { accountId: f.accountId, source };
    // One account ownership read plus the matching transactions.
    const ids = source === "csv" ? csvIds : [];
    for (const sort of ["newest", "oldest"] as const) {
      await f.alice.run(async (ctx) => {
        const result = await ctx.runQuery(api.transactions.list, {
          ...args,
          sort,
          paginationOpts: { cursor: null, numItems: 50 },
        });
        expect(result.isDone).toBe(true);
        expect(result.page.map((tx) => tx._id)).toEqual(
          sort === "oldest" ? ids : [...ids].reverse(),
        );
        const metrics = await ctx.meta.getTransactionMetrics();
        expect(metrics.documentsRead.used).toBe(1 + ids.length);
      });
    }
    await f.alice.run(async (ctx) => {
      const result = await ctx.runQuery(api.transactions.summary, args);
      expect(result).toEqual({
        count: ids.length,
        totalCents: ids.length * f.fields.amountCents,
        unreviewed: ids.length,
        complete: true,
      });
      const metrics = await ctx.meta.getTransactionMetrics();
      expect(metrics.documentsRead.used).toBe(1 + ids.length);
    });
  }
});
