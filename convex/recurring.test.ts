/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

test("automatic payments read only due merchants and preserve competing matches across the range edge", async () => {
  const t = convexTest(schema, import.meta.glob("./**/*.ts"));
  const { userId, otherAccount } = await t.run(async ({ db }) => {
    const userId = await db.insert("users", { name: "Fictional QA" });
    const account = (name: string) =>
      db.insert("accounts", {
        userId,
        name,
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
    const accountId = await account("Checking");
    const otherAccount = await account("Joint");
    const groupId = await db.insert("groups", {
      userId,
      name: "Expenses",
      kind: "expense",
      order: 0,
    });
    const categoryId = await db.insert("categories", {
      userId,
      groupId,
      name: "Subscriptions",
      emoji: "S",
      enabled: true,
      order: 0,
    });
    for (let i = 0; i < 30; i++) {
      const name = `Store ${i}`;
      const merchantId = await db.insert("merchants", {
        userId,
        name,
        normalizedName: name.toLowerCase(),
        color: "#123456",
        transactionCount: 10,
      });
      const fields = {
        userId,
        accountId,
        categoryId,
        merchantId,
        source: "manual" as const,
      };
      if (i < 5)
        await db.insert("recurring", {
          ...fields,
          active: true,
          amountCents: 1500,
          nextDate: "2026-09-15",
          frequency: "monthly",
          note: "",
        });
      for (let day = 10; day < 20; day++)
        await db.insert("transactions", {
          ...fields,
          date: `2026-09-${day}`,
          amountCents: day * 100,
          originalName: name,
          notes: "",
          tagIds: [],
          reviewed: true,
          hidden: false,
          pending: false,
          splits: [],
          searchText: name.toLowerCase(),
          updatedAt: 0,
          editedFields: [],
        });
    }
    return { userId, otherAccount };
  });
  const range = { from: "2026-09-10", to: "2026-09-24" };
  const alice = t.withIdentity({ subject: userId });
  const measure = () =>
    alice.run(async (ctx) => {
      const matches = await ctx.runQuery(
        api.recurring.automaticPayments,
        range,
      );
      const metrics = await ctx.meta.getTransactionMetrics();
      return {
        matches,
        reads: metrics.documentsRead.used,
        queries: metrics.databaseQueries.used,
      };
    });
  const due = await measure();
  await t.run(async ({ db }) => {
    for (const row of await db.query("recurring").collect())
      await db.patch(row._id, { nextDate: "2026-09-28" });
  });
  const idle = await measure();
  expect(due.matches).toHaveLength(5);
  // Five schedules and seven posting days per due merchant.
  expect(due.reads).toBe(40);
  expect(idle.matches).toEqual([]);
  expect(idle.reads).toBe(5);
  expect(idle.queries).toBe(1);

  // September 10 is three days from both September 7 and September 13.
  const expected = await t.run(async ({ db }) => {
    const schedule = (await db.query("recurring").first())!;
    const { merchantId, accountId, categoryId } = schedule;
    const fields = {
      userId,
      merchantId,
      accountId,
      categoryId,
      active: true,
      source: "manual" as const,
      frequency: "monthly" as const,
      note: "",
      amountCents: 1000,
    };
    await db.patch(schedule._id, { nextDate: "2026-09-07", amountCents: 1000 });
    const nextDate = "2026-09-13";
    await db.insert("recurring", { ...fields, nextDate });
    const recurringId = await db.insert("recurring", {
      ...fields,
      nextDate,
      accountId: otherAccount,
    });
    const transactionId = await db.insert("transactions", {
      userId,
      merchantId,
      categoryId,
      accountId: otherAccount,
      date: "2026-09-10",
      amountCents: 1000,
      originalName: "Store 0",
      notes: "",
      tagIds: [],
      reviewed: true,
      hidden: false,
      pending: false,
      splits: [],
      searchText: "store 0",
      updatedAt: 0,
      editedFields: [],
      source: "manual",
    });
    return { recurringId, transactionId, date: nextDate, paid: true };
  });
  expect(
    await alice.query(api.recurring.automaticPayments, {
      ...range,
      from: "2026-09-12",
    }),
  ).toEqual([expected]);
});
