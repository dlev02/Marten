/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { publicIpv4 } from "./lib/safeWebsiteRequest";
import { sniffImage } from "./lib/merchantImageValidation";

const modules = import.meta.glob("./**/*.ts");

test("file capabilities cannot cross owners or survive revocation, migration or workspace clearing", async () => {
  const t = convexTest(schema, modules);
  const [a, b] = await t.run(async (ctx) => [
    await ctx.db.insert("users", { email: "alice-security@example.test" }),
    await ctx.db.insert("users", { email: "bob-security@example.test" }),
  ]);
  const sessionId = await t.run((ctx) =>
    ctx.db.insert("authSessions", {
      userId: a,
      expirationTime: Date.now() + 86400_000,
    }),
  );
  const alice = t.withIdentity({ subject: `${a}|${sessionId}` });
  const bob = t.withIdentity({ subject: b });
  await alice.mutation(api.workspace.initialize, { sample: false });
  await bob.mutation(api.workspace.initialize, { sample: false });
  const { accounts, categories } = await alice.mutation(
    api.imports.prepareDestinations,
    {
      accounts: [{ name: "Fictional Checking", kind: "cash", closed: false }],
      categories: [
        { name: "Fictional purchases", kind: "expense", emoji: "🛒" },
      ],
    },
  );
  const ids = await t.run(async (ctx) => {
    const merchantId = await ctx.db.insert("merchants", {
      userId: a,
      name: "Fictional shop",
      normalizedName: "fictional shop",
      color: "var(--muted)",
      transactionCount: 1,
    });
    const transactionId = await ctx.db.insert("transactions", {
      userId: a,
      accountId: accounts[0]._id,
      categoryId: categories[0]._id,
      merchantId,
      date: "2026-01-01",
      amountCents: 100,
      originalName: "Fictional shop",
      notes: "",
      tagIds: [],
      reviewed: false,
      hidden: false,
      pending: false,
      splits: [],
      source: "manual",
      updatedAt: Date.now(),
      editedFields: [],
      searchText: "fictional shop",
    });
    const storageId = await ctx.storage.store(
      new Blob(["%PDF-1.7 fictional receipt"], { type: "application/pdf" }),
    );
    const receiptId = await ctx.db.insert("attachments", {
      userId: a,
      transactionId,
      storageId,
      name: "receipt.pdf",
      contentType: "application/pdf",
      size: 27,
    });
    await ctx.db.insert("merchantAliases", {
      userId: a,
      merchantId,
      normalizedName: "old shop",
    });
    return { receiptId, storageId, transactionId };
  });
  expect((await t.fetch(`/receipts?id=${ids.receiptId}`)).status).toBe(404);
  expect((await bob.fetch(`/receipts?id=${ids.receiptId}`)).status).toBe(404);
  const download = await alice.fetch(`/receipts?id=${ids.receiptId}`);
  expect(download.status).toBe(200);
  expect(download.headers.get("cache-control")).toContain("no-store");
  expect(await download.text()).toContain("fictional receipt");
  const detail = await alice.query(api.transactions.detail, {
    id: ids.transactionId,
  });
  expect(detail.attachments[0]).not.toHaveProperty("storageId");
  expect(detail.attachments[0]).not.toHaveProperty("url");
  // The former storage-ID attack now fails shape validation before any blob is touched.
  expect(
    (
      await bob.fetch("/imports/upload?kind=transactions", {
        method: "POST",
        body: JSON.stringify({ storageId: ids.storageId, total: 1 }),
      })
    ).status,
  ).toBe(400);
  expect(
    await t.run(async (ctx) => (await ctx.storage.get(ids.storageId)) !== null),
  ).toBe(true);
  expect(
    (
      await bob.fetch("/imports/upload?kind=transactions", {
        method: "POST",
        headers: { "Content-Length": String(21 * 1024 * 1024) },
        body: "[]",
      })
    ).status,
  ).toBe(413);
  expect(
    (
      await alice.fetch("/receipts?id=x", {
        headers: { Origin: "https://attacker.example" },
      })
    ).status,
  ).toBe(403);
  expect(
    await t.action(internal.securityMaintenance.rotateReceiptUrls, {
      cursor: null,
    }),
  ).toMatchObject({ changed: 1, done: true });
  expect(await t.run((ctx) => ctx.storage.get(ids.storageId))).toBeNull();
  expect((await alice.fetch(`/receipts?id=${ids.receiptId}`)).status).toBe(200);
  // Revoke one session while the receipt still exists and another session can still read it.
  const secondSessionId = await t.run((ctx) =>
    ctx.db.insert("authSessions", {
      userId: a,
      expirationTime: Date.now() + 86400_000,
    }),
  );
  const aliceSecond = t.withIdentity({ subject: `${a}|${secondSessionId}` });
  await t.run((ctx) => ctx.db.delete(sessionId));
  expect((await alice.fetch(`/receipts?id=${ids.receiptId}`)).status).toBe(404);
  expect(
    (await aliceSecond.fetch(`/receipts?id=${ids.receiptId}`)).status,
  ).toBe(200);
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["[]"])));
  const jobId = await t.mutation(internal.imports.start, {
    userId: a,
    storageId,
    kind: "balances",
    total: 1,
  });
  // First clear call fences a job even if its scheduled action was already running.
  await aliceSecond.mutation(api.workspace.clearWorkspace, {
    confirmation: "CLEAR",
  });
  await expect(
    t.mutation(internal.imports.balanceBatch, {
      jobId,
      accountId: accounts[0]._id,
      rows: [{ date: "2026-01-01", balanceCents: 1 }],
      accounts: 1,
    }),
  ).rejects.toThrow();
  while (
    !(
      await aliceSecond.mutation(api.workspace.clearWorkspace, {
        confirmation: "CLEAR",
      })
    ).done
  ) {
    /* bounded batches */
  }
  expect(await t.run((ctx) => ctx.db.get(jobId))).toBeNull();
  expect(await t.run((ctx) => ctx.storage.get(storageId))).toBeNull();
  expect(
    await t.run((ctx) => ctx.db.query("merchantAliases").collect()),
  ).toEqual([]);
  await t.run((ctx) => ctx.db.delete(secondSessionId));
  expect(
    (await aliceSecond.fetch(`/receipts?id=${ids.receiptId}`)).status,
  ).toBe(404);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
  for (const blocked of [
    "127.0.0.1",
    "10.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.0.1",
    "192.0.0.1",
    "192.0.2.1",
    "100.64.0.1",
    "198.18.0.1",
    "224.0.0.1",
    "010.0.0.1",
    " 1.1.1.1",
    "",
    "::1",
  ])
    expect(publicIpv4(blocked)).toBe(false);
  expect(publicIpv4("1.1.1.1")).toBe(true);
  expect(publicIpv4("192.0.78.24")).toBe(true);
});

test("uploadMerchantLogo validates image bytes and clears stale logoUrl; deleteTag clears saved report references", async () => {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const userId = await t.run((ctx) =>
    ctx.db.insert("users", { email: "logo-owner@example.test" }),
  );
  const owner = t.withIdentity({ subject: userId });
  await owner.mutation(api.workspace.initialize, { sample: false });
  const merchantId = await t.run((ctx) =>
    ctx.db.insert("merchants", {
      userId,
      name: "Logo Shop",
      normalizedName: "logo shop",
      color: "#356587",
      transactionCount: 0,
      logoUrl: "/logos/stale.svg",
    }),
  );
  await expect(
    owner.action(api.settings.uploadMerchantLogo, {
      merchantId,
      contentType: "image/png",
      bytes: new TextEncoder().encode("<html>not an image</html>").buffer,
    }),
  ).rejects.toThrow("JPEG, PNG, or WebP");
  expect(
    await t.run((ctx) => ctx.db.system.query("_storage").collect()),
  ).toHaveLength(0);
  const png = Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5xkAAAAASUVORK5CYII=",
    ),
    (c) => c.charCodeAt(0),
  ).buffer;
  await owner.action(api.settings.uploadMerchantLogo, {
    merchantId,
    contentType: "image/png",
    bytes: png,
  });
  const updatedMerchant = await t.run((ctx) => ctx.db.get(merchantId));
  expect(updatedMerchant?.logoStorageId).toBeDefined();
  expect(updatedMerchant?.logoUrl).toBeUndefined();

  const tagId = await owner.mutation(api.settings.saveTag, {
    name: "Trip",
    color: "#356587",
    order: 0,
  });
  const reportId = await t.run((ctx) =>
    ctx.db.insert("savedReports", {
      userId,
      name: "Trip Report",
      report: "spending",
      groupBy: "category",
      chart: "bar",
      from: "2026-01-01",
      to: "2026-12-31",
      tagId,
    }),
  );
  await owner.mutation(api.settings.deleteTag, { id: tagId });
  expect((await t.run((ctx) => ctx.db.get(reportId)))?.tagId).toBeUndefined();
});

test("sniffImage rejects namespaced, XHTML, processing-instruction and encoded SVG payloads while keeping ordinary logos", () => {
  const bytes = (value: string) => new TextEncoder().encode(value);
  for (const malicious of [
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/2000/svg"><x:script>alert(1)</x:script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:é="http://www.w3.org/2000/svg"><é:script>alert(1)</é:script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/2000/svg"><x:foreignObject><form xmlns="http://www.w3.org/1999/xhtml"><input/></form></x:foreignObject></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><meta xmlns="http://www.w3.org/1999/xhtml" http-equiv="refresh" content="0;url=https://evil.example"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><img xmlns="http://www.w3.org/1999/xhtml" srcset="https://evil.example/a.png"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:&#117;rl(https://evil.example/a)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:\\75rl(https://evil.example/a)"/></svg>',
    '<?xml-stylesheet type="text/xsl" data="x"?><svg xmlns="http://www.w3.org/2000/svg"></svg>',
    '<?xml version="1.0" encoding="ISO-8859-1"?><svg xmlns="http://www.w3.org/2000/svg"></svg>',
  ])
    expect(sniffImage(bytes(malicious))).toBeNull();
  expect(
    sniffImage(
      new Uint8Array([
        0xff, 0xfe, 0x3c, 0x00, 0x73, 0x00, 0x76, 0x00, 0x67, 0x00, 0x3e, 0x00,
      ]),
    ),
  ).toBeNull();
  expect(
    sniffImage(
      bytes(
        '<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><metadata><rdf:RDF/></metadata><sodipodi:namedview/><path d="M0 0h24v24H0z" fill="#356587"/></svg>',
      ),
    ),
  ).toBe("image/svg+xml");
});
