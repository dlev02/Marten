/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { importMappedRows } from "./transactions";
import schema from "./schema";
const modules = import.meta.glob("./**/*.ts");
async function fixture() {
  const t = convexTest(schema, modules);
  const a = await t.run((ctx) =>
    ctx.db.insert("users", { email: "import-qa@example.test" }),
  );
  await t
    .withIdentity({ subject: a })
    .mutation(api.workspace.initialize, { sample: false });
  const b = await t.run((ctx) =>
    ctx.db.insert("users", { email: "other-import-qa@example.test" }),
  );
  return {
    t,
    a,
    alice: t.withIdentity({ subject: a }),
    bob: t.withIdentity({ subject: b }),
  };
}
const args = {
  accounts: [
    { name: "Old Visa (...1234)", kind: "credit" as const, closed: true },
  ],
  categories: [{ name: "Hotels", kind: "expense" as const, emoji: "🏨" }],
};
test("destinations are owned, retry-safe and preserve history without an invented snapshot", async () => {
  const { t, alice, bob } = await fixture();
  const first = await alice.mutation(api.imports.prepareDestinations, args);
  expect(first.accounts[0]).toMatchObject({
    manual: true,
    closed: true,
    balanceCents: 0,
    mask: "1234",
  });
  expect(await alice.mutation(api.imports.prepareDestinations, args)).toEqual(
    first,
  );
  const other = await bob.mutation(api.imports.prepareDestinations, args);
  expect(other.accounts[0]._id).not.toBe(first.accounts[0]._id);
  expect(other.categories[0]._id).not.toBe(first.categories[0]._id);
  expect(await t.run((ctx) => ctx.db.query("balances").collect())).toHaveLength(
    0,
  );
  const result = await alice.mutation(api.transactions.importMapped, {
    rows: [
      {
        key: "a".repeat(64),
        accountId: first.accounts[0]._id,
        categoryId: first.categories[0]._id,
        categoryMatched: true,
        merchantName: "Fictional Hotel",
        date: "2020-01-01",
        amountCents: 12000,
        originalName: "FICTIONAL HOTEL",
        notes: "Historical purchase",
      },
    ],
  });
  expect(result.inserted).toBe(1);
});
test("invalid preparation rolls back accounts and categories together", async () => {
  const { t, alice } = await fixture();
  await expect(
    alice.mutation(api.imports.prepareDestinations, {
      ...args,
      categories: [{ ...args.categories[0], name: "" }],
    }),
  ).rejects.toThrow();
  expect(await t.run((ctx) => ctx.db.query("accounts").collect())).toEqual([]);
  await expect(
    alice.mutation(api.imports.prepareDestinations, {
      accounts: Array.from({ length: 101 }, () => args.accounts[0]),
      categories: [],
    }),
  ).rejects.toThrow("100");
});
test("new workspaces start with complete illustrated groups and keep user changes on later visits", async () => {
  const { t, alice, bob } = await fixture();
  await alice.mutation(api.workspace.initialize, { sample: false });
  const initial = await alice.query(api.workspace.metadata, {});
  expect(initial.categories.length).toBeGreaterThan(70);
  expect(new Set(initial.categories.map((c) => c.name)).size).toBe(
    initial.categories.length,
  );
  for (const name of [
    "Housing",
    "Food & drink",
    "Auto & transport",
    "Travel",
    "Shopping",
    "Health & wellness",
    "Education",
    "Bills & utilities",
    "Financial",
  ])
    expect(
      initial.groups.some((g) => g.name === name),
      name,
    ).toBe(true);
  const kind = (name: string) =>
    initial.groups.find(
      (g) => g._id === initial.categories.find((c) => c.name === name)?.groupId,
    )?.kind;
  expect(kind("Credit card payment")).toBe("transfer");
  expect(kind("Loan principal")).toBe("transfer");
  expect(kind("Pharmacy")).toBe("expense");
  expect(kind("Paycheck")).toBe("income");
  const deleted = initial.categories.find((c) => c.name === "Souvenirs")!;
  const renamed = initial.categories.find((c) => c.name === "Groceries")!;
  await t.run(async (ctx) => {
    await ctx.db.delete(deleted._id);
    await ctx.db.patch(renamed._id, { name: "My groceries", enabled: false });
  });
  await alice.mutation(api.workspace.initialize, { sample: false });
  const revisited = await alice.query(api.workspace.metadata, {});
  expect(revisited.categories).toHaveLength(initial.categories.length - 1);
  expect(revisited.categories.find((c) => c._id === renamed._id)).toMatchObject(
    { name: "My groceries", enabled: false },
  );
  expect((await bob.query(api.workspace.metadata, {})).categories).toHaveLength(
    0,
  );
});

test("a background job saves uploaded rows in batches, reports progress, and cleans up", async () => {
  const { t, a, alice, bob } = await fixture();
  await alice.mutation(api.workspace.initialize, { name: "QA", sample: false });
  const { accounts, categories } = await alice.mutation(
    api.imports.prepareDestinations,
    {
      accounts: [{ name: "Job checking", kind: "cash", closed: false }],
      categories: [{ name: "Job groceries", kind: "expense", emoji: "🥑" }],
    },
  );
  const rows = Array.from({ length: 205 }, (_, index) => ({
    key: index.toString(16).padStart(64, "0"),
    accountId: accounts[0]._id,
    categoryId: categories[0]._id,
    merchantName: "Job Market",
    date: "2026-03-01",
    amountCents: 100 + index,
    originalName: `JOB MARKET ${index}`,
    notes: "",
    tags: index % 2 ? ["weekly"] : [],
    reviewed: false,
  }));
  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob([JSON.stringify(rows)])),
  );
  await expect(
    t.mutation(internal.imports.start, {
      userId: a,
      kind: "transactions",
      storageId,
      total: 0,
    }),
  ).rejects.toThrow("between 1 and 50,000");
  const jobId = await t.mutation(internal.imports.start, {
    userId: a,
    kind: "transactions",
    storageId,
    total: rows.length,
  });
  expect(await alice.query(api.imports.latest, {})).toMatchObject({
    _id: jobId,
    status: "queued",
    processed: 0,
  });
  await expect(
    t.mutation(internal.imports.start, {
      userId: a,
      kind: "transactions",
      storageId,
      total: rows.length,
    }),
  ).rejects.toThrow("already running");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
  const job = await alice.query(api.imports.latest, {});
  expect(job).toMatchObject({
    status: "done",
    processed: 205,
    inserted: 205,
    matched: 0,
    skipped: 0,
    acknowledged: false,
  });
  expect(job).not.toHaveProperty("storageId");
  expect(await t.run((ctx) => ctx.storage.getUrl(storageId))).toBeNull();
  expect(
    (await t.run((ctx) => ctx.db.query("transactions").collect())).length,
  ).toBe(205);
  // Bob never sees Alice's job, and acknowledging is idempotent.
  expect(await bob.query(api.imports.latest, {})).toBeNull();
  await alice.mutation(api.imports.acknowledge, { jobId });
  await alice.mutation(api.imports.acknowledge, { jobId });
  expect((await alice.query(api.imports.latest, {}))?.acknowledged).toBe(true);
  // Re-running the same rows skips them all.
  const again = await t.run((ctx) =>
    ctx.storage.store(new Blob([JSON.stringify(rows)])),
  );
  await t.mutation(internal.imports.start, {
    userId: a,
    kind: "transactions",
    storageId: again,
    total: rows.length,
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
  expect(await alice.query(api.imports.latest, {})).toMatchObject({
    status: "done",
    inserted: 0,
    skipped: 205,
  });
  await expect(
    bob.mutation(api.imports.undoImport, { jobId }),
  ).rejects.toThrow();
  const adopted = await t.run(async (ctx) => {
    const row = (await ctx.db.query("transactions").first())!;
    await ctx.db.patch(row._id, { source: "plaid" });
    return row._id;
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await alice.mutation(api.imports.undoImport, { jobId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run((ctx) => ctx.db.get(jobId))).toMatchObject({
      undoState: "done",
      undone: 204,
    });
    expect(
      await t.run(async (ctx) =>
        (await ctx.db.query("transactions").collect()).map((r) => r._id),
      ),
    ).toEqual([adopted]);
  } finally {
    vi.useRealTimers();
  }
});

test("a balance job groups rows by account and sets manual balances", async () => {
  const { t, a, alice } = await fixture();
  await alice.mutation(api.workspace.initialize, { name: "QA", sample: false });
  const { accounts } = await alice.mutation(api.imports.prepareDestinations, {
    accounts: [
      { name: "Job savings", kind: "cash", closed: false },
      { name: "Job card", kind: "credit", closed: false },
    ],
    categories: [],
  });
  const rows = [
    { accountId: accounts[0]._id, date: "2026-01-01", balanceCents: 1000 },
    { accountId: accounts[1]._id, date: "2026-01-01", balanceCents: 500 },
    { accountId: accounts[0]._id, date: "2026-01-02", balanceCents: 1200 },
  ];
  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob([JSON.stringify(rows)])),
  );
  await t.mutation(internal.imports.start, {
    userId: a,
    kind: "balances",
    storageId,
    total: rows.length,
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
  expect(await alice.query(api.imports.latest, {})).toMatchObject({
    status: "done",
    processed: 3,
    updates: 3,
    accounts: 2,
  });
  expect(
    (await t.run((ctx) => ctx.db.get(accounts[0]._id)))?.balanceCents,
  ).toBe(1200);
  expect(
    (await t.run((ctx) => ctx.db.get(accounts[1]._id)))?.balanceCents,
  ).toBe(500);
});

test.each([
  ["malformed", "The uploaded rows could not be read."],
  ["missing", "The uploaded rows were not found."],
])(
  "a %s upload fails without retaining a storage reference",
  async (kind, error) => {
    const { t, a, alice } = await fixture();
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob(["not json"])),
    );
    const jobId = await t.mutation(internal.imports.start, {
      userId: a,
      kind: "transactions",
      storageId,
      total: 3,
    });
    if (kind === "missing") await t.run((ctx) => ctx.storage.delete(storageId));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.useRealTimers();
    expect(await alice.query(api.imports.latest, {})).toMatchObject({
      status: "failed",
      error,
    });
    expect(await t.run((ctx) => ctx.db.get(jobId))).not.toHaveProperty(
      "storageId",
    );
  },
);

test("mapped imports write job and match-disable metadata on insert without follow-up patches", async () => {
  const { t, a, alice } = await fixture();
  await alice.mutation(api.workspace.initialize, { name: "QA", sample: false });
  const { accounts, categories } = await alice.mutation(
    api.imports.prepareDestinations,
    {
      accounts: [{ name: "Batch checking", kind: "cash", closed: false }],
      categories: [{ name: "Batch groceries", kind: "expense", emoji: "🥑" }],
    },
  );
  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob(["[]"], { type: "application/json" })),
  );
  const jobId = await t.run((ctx) =>
    ctx.db.insert("importJobs", {
      userId: a,
      kind: "transactions",
      status: "running",
      storageId,
      total: 20,
      processed: 0,
      inserted: 0,
      matched: 0,
      skipped: 0,
      updates: 0,
      accounts: 0,
      acknowledged: false,
      startedAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  const jobRows = Array.from({ length: 20 }, (_, i) => ({
    key: i.toString(16).padStart(64, "0"),
    accountId: accounts[0]._id,
    categoryId: categories[0]._id,
    categoryMatched: true,
    descriptionInferred: i < 5,
    merchantName: i < 5 ? "" : i % 2 === 0 ? "Corner Market" : "City Transit",
    date: `2026-03-${String(i + 1).padStart(2, "0")}`,
    amountCents: 1000 + i * 25,
    originalName: i < 5 ? "Groceries" : `PURCHASE ${i}`,
    notes: "imported",
    tags: [],
    reviewed: false,
  }));

  // 20 transaction inserts + 3 merchant inserts + 3 merchant count patches + 1 job progress patch = 27 writes.
  const jobWrites = await t.run(async (ctx) => {
    const before = await ctx.meta.getTransactionMetrics();
    await ctx.runMutation(internal.imports.transactionBatch, {
      jobId,
      rows: jobRows,
    });
    const after = await ctx.meta.getTransactionMetrics();
    return after.documentsWritten.used - before.documentsWritten.used;
  });
  expect(jobWrites).toBe(27);

  const indexed = await t.run((ctx) =>
    ctx.db
      .query("transactions")
      .withIndex("by_userId_and_importJobId", (q) =>
        q.eq("userId", a).eq("importJobId", jobId),
      )
      .collect(),
  );
  expect(indexed).toHaveLength(20);
  const inferred = indexed.filter((row) => row.importMatchDisabled === true);
  const explicit = indexed.filter((row) => !("importMatchDisabled" in row));
  expect(inferred).toHaveLength(5);
  expect(explicit).toHaveLength(15);
  expect(indexed.every((row) => row.importJobId === jobId)).toBe(true);

  await t.mutation(internal.imports.recordProgress, {
    jobId,
    patch: { status: "done", storageId: null },
  });
  const newerId = await t.run((ctx) =>
    ctx.db.insert("importJobs", {
      userId: a,
      kind: "transactions",
      status: "queued",
      total: 1,
      processed: 0,
      inserted: 0,
      matched: 0,
      skipped: 0,
      updates: 0,
      accounts: 0,
      acknowledged: false,
      startedAt: Date.now() - 960000,
      updatedAt: Date.now() - 960000,
    }),
  );
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await alice.mutation(api.imports.undoImport, { jobId });
    await t.run((ctx) =>
      ctx.db.patch(newerId, { status: "done", undoState: "available" }),
    );
    await expect(
      alice.mutation(api.imports.undoImport, { jobId: newerId }),
    ).rejects.toThrow("Wait for the current import");
    const upload = await t.run((ctx) => ctx.storage.store(new Blob(["[]"])));
    await expect(
      t.mutation(internal.imports.start, {
        userId: a,
        kind: "transactions",
        storageId: upload,
        total: 1,
      }),
    ).rejects.toThrow("already running");
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  } finally {
    vi.useRealTimers();
  }
  expect(await t.run((ctx) => ctx.db.get(jobId))).toMatchObject({
    undoState: "done",
    undone: 20,
  });
  expect(
    await t.run((ctx) => ctx.db.query("transactions").collect()),
  ).toHaveLength(0);

  // Direct dialog import without importJobId omits importJobId and writes importMatchDisabled only when inferred.
  const directRows = [
    {
      ...jobRows[0],
      key: "b".repeat(64),
      descriptionInferred: true,
    },
    {
      ...jobRows[6],
      key: "c".repeat(64),
      descriptionInferred: false,
    },
  ];
  // 2 transaction inserts + 2 existing merchant count patches = 4 writes.
  const directWrites = await alice.run(async (ctx) => {
    const before = await ctx.meta.getTransactionMetrics();
    const res = await ctx.runMutation(api.transactions.importMapped, {
      rows: directRows,
    });
    expect(res).toEqual({ inserted: 2, skipped: 0, matched: 0 });
    const after = await ctx.meta.getTransactionMetrics();
    return after.documentsWritten.used - before.documentsWritten.used;
  });
  expect(directWrites).toBe(4);

  const directDocs = await t.run((ctx) =>
    ctx.db.query("transactions").collect(),
  );
  expect(directDocs).toHaveLength(2);
  const directInferred = directDocs.find(
    (row) => row.importKey === `mapped-v1:${"b".repeat(64)}`,
  )!;
  const directExplicit = directDocs.find(
    (row) => row.importKey === `mapped-v1:${"c".repeat(64)}`,
  )!;
  expect("importJobId" in directInferred).toBe(false);
  expect(directInferred.importMatchDisabled).toBe(true);
  expect("importJobId" in directExplicit).toBe(false);
  expect("importMatchDisabled" in directExplicit).toBe(false);
});

async function mappedFixture() {
  const { t, a, alice } = await fixture();
  const { accounts, categories } = await alice.mutation(
    api.imports.prepareDestinations,
    args,
  );
  const row = (i: number) => ({
    key: i.toString(16).padStart(64, "0"),
    accountId: accounts[0]._id,
    categoryId: categories[0]._id,
    merchantName: i % 2 ? "Corner Market" : "City Transit",
    date: `2024-03-${String((i % 31) + 1).padStart(2, "0")}`,
    amountCents: 1000 + i * 25,
    originalName: `PURCHASE ${i}`,
    notes: "",
  });
  return { t, a, alice, row };
}

test("tagless imports avoid nearby CSV scans and workspace tag reads", async () => {
  const { t, a, alice, row } = await mappedFixture();
  await alice.mutation(api.transactions.importMapped, {
    rows: Array.from({ length: 100 }, (_, i) => row(i)),
  });
  const rows = Array.from({ length: 50 }, (_, i) => row(100 + i));
  const metrics = await t.run(async (ctx) => {
    const queries = vi.spyOn(ctx.db, "query");
    const result = await importMappedRows({ ...ctx, userId: a }, rows);
    expect(queries).not.toHaveBeenCalledWith("tags");
    expect(result).toEqual({ inserted: 50, matched: 0, skipped: 0 });
    return ctx.meta.getTransactionMetrics();
  });
  expect(metrics.documentsRead.used).toBeLessThan(100);
  expect(metrics.bytesRead.used).toBeLessThan(50_000);
});

test.each([
  ["2024-03-10", "2024-03-07"],
  ["2024-03-10", "2024-03-13"],
  ["2024-02-29", "2024-03-03"],
])(
  "mapped row %s enriches a manual purchase on %s",
  async (date, purchaseDate) => {
    const { t, a, alice, row } = await mappedFixture();
    const purchase = row(1);
    const merchantId = await t.run((ctx) =>
      ctx.db.insert("merchants", {
        userId: a,
        name: "Corner Market",
        normalizedName: "corner market",
        color: "#648981",
        transactionCount: 0,
      }),
    );
    const id = await alice.mutation(api.transactions.create, {
      accountId: purchase.accountId,
      categoryId: purchase.categoryId,
      merchantId,
      date: purchaseDate,
      amountCents: purchase.amountCents,
      originalName: purchase.originalName,
      notes: "",
      tagIds: [],
      reviewed: false,
      pending: false,
      hidden: false,
      splits: [],
    });
    for (const invalid of ["2024-02-31", "invalid"])
      await expect(
        alice.mutation(api.transactions.importMapped, {
          rows: [{ ...purchase, date: invalid, notes: "Invalid" }],
        }),
      ).rejects.toThrow("Enter a valid date.");
    const other = { ...row(0), date };
    const result = await alice.mutation(api.transactions.importMapped, {
      rows: [
        { ...other, tags: ["Trip"] },
        {
          ...purchase,
          date,
          notes: "Hotel",
          reviewed: true,
          tags: ["trip", "Trip", "Work"],
        },
      ],
    });
    expect(result).toEqual({ inserted: 1, matched: 1, skipped: 0 });
    const tags = await t.run((ctx) => ctx.db.query("tags").collect());
    expect(tags.map((tag) => tag.name)).toEqual(["Trip", "Work"]);
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
      source: "manual",
      notes: "Hotel",
      reviewed: true,
      tagIds: tags.map((tag) => tag._id),
      importKey: `mapped-v1:${purchase.key}`,
    });
  },
);

test("a malformed date on an imported key does not break retries", async () => {
  const { alice, row } = await mappedFixture();
  await alice.mutation(api.transactions.importMapped, { rows: [row(0)] });
  expect(
    await alice.mutation(api.transactions.importMapped, {
      rows: [row(1), { ...row(0), date: "invalid" }, row(2)],
    }),
  ).toEqual({ inserted: 2, matched: 0, skipped: 1 });
});
