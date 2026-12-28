import { chartDefaults } from "./lib/chartDefaults";
import { navigationItem, navPageIds } from "./lib/navigation";
import type { UserRead, UserMutationCtx } from "./lib/access";
import type { Doc, Id } from "./_generated/dataModel";
import type { Infer } from "convex/values";
import { v, ConvexError } from "convex/values";
import schema from "./schema";
import {
  userQuery,
  userMutation,
  userAction,
  owned,
  text,
  date,
  cents,
} from "./lib/access";
import { accountKind, avatarPreset } from "./validators";
import type { AgentActor } from "./lib/agentActor";
import { dashboardWidgetIds } from "./lib/dashboardWidgets";
import { api, internal } from "./_generated/api";
import { internalAction, internalMutation } from "./_generated/server";
import { plaidRequest } from "./lib/plaidApi";
import { seedCategories, seedSample } from "./sample";
import {
  changeMerchantCount,
  createVerifiedRefs,
  flushMerchantCountDeltas,
  type MerchantCountDeltas,
  refreshSearch,
  unionTags,
  type TransactionFields,
} from "./lib/transactions";
import { TRANSACTION_LIMITS } from "./lib/limits";
import { investmentEventKey } from "./lib/investmentData";
import {
  isSyncing,
  releaseInvestments,
  stopAccountSync,
} from "./lib/accountSync";
import {
  accountMergeEligibility,
  findMergeMatch,
  isStalePending,
  mergePlan,
} from "./lib/accountMerge";

const institutions = schema
  .doc("plaidItems")
  .omit(
    "accessToken",
    "plaidItemId",
    "cursor",
    "syncLease",
    "excludedAccounts",
  );
const bridgeConnections = schema
  .doc("simplefinConnections")
  .omit("accessUrl", "syncLease", "syncVersion");
/**
 * The workspace metadata is read in slices so each client subscription only
 * re-runs when its own tables change: a bank sync that bumps balances or a
 * merchant's transaction count no longer re-sends categories, rules and the
 * profile. `readWorkspace` still assembles the whole shape for reports and tests.
 */
const limitMessage =
  "This workspace exceeds the supported item limit. Contact support before adding more items.";
function checkLimit(rows: unknown[], limit: number) {
  if (rows.length > limit) throw new ConvexError(limitMessage);
}
const profileValidator = v.union(
  schema
    .doc("profiles")
    .omit("photoStorageId")
    .extend({ avatarUrl: v.union(v.string(), v.null()) }),
  v.null(),
);
const merchantValidator = schema
  .doc("merchants")
  .omit("logoStorageId")
  .extend({ resolvedLogoUrl: v.union(v.string(), v.null()) });
const taxonomyValidator = v.object({
  groups: v.array(schema.doc("groups")),
  categories: v.array(schema.doc("categories")),
  tags: v.array(schema.doc("tags")),
});
const planningValidator = v.object({
  rules: v.array(schema.doc("rules")),
  recurring: v.array(schema.doc("recurring")),
  savedReports: v.array(schema.doc("savedReports")),
});
async function readProfile(ctx: UserRead) {
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
    .unique();
  if (!profile) return null;
  const { photoStorageId, ...safe } = profile;
  return {
    ...safe,
    avatarUrl: photoStorageId ? await ctx.storage.getUrl(photoStorageId) : null,
  };
}
export function loadWorkspaceAccounts(ctx: UserRead) {
  return ctx.db
    .query("accounts")
    .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
    .take(201);
}
export async function readAccounts(ctx: UserRead) {
  const accounts = await loadWorkspaceAccounts(ctx);
  checkLimit(accounts, 200);
  return accounts;
}
async function readInstitutions(ctx: UserRead) {
  const items = await ctx.db
    .query("plaidItems")
    .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
    .take(101);
  checkLimit(items, 100);
  return items.map(
    ({
      accessToken: _token,
      plaidItemId: _item,
      cursor: _cursor,
      syncLease: _lease,
      excludedAccounts: _excluded,
      ...safe
    }) => safe,
  );
}
async function readBridgeConnections(ctx: UserRead) {
  const rows = await ctx.db
    .query("simplefinConnections")
    .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
    .take(10);
  return rows.map(
    ({
      accessUrl: _url,
      syncLease: _lease,
      syncVersion: _version,
      ...safe
    }) => safe,
  );
}
export async function readTaxonomy(ctx: UserRead) {
  const [groups, categories, tags] = await Promise.all([
    ctx.db
      .query("groups")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .take(201),
    ctx.db
      .query("categories")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .take(501),
    ctx.db
      .query("tags")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .take(201),
  ]);
  checkLimit(groups, 200);
  checkLimit(categories, 500);
  checkLimit(tags, 200);
  return {
    groups: groups.sort((a, b) => a.order - b.order),
    categories: categories.sort((a, b) => a.order - b.order),
    tags: tags.sort((a, b) => a.order - b.order),
  };
}
/** Stay comfortably under Convex's 8,192-item return array ceiling without locking out large histories. */
const MERCHANT_READ_LIMIT = 5000;
async function readMerchants(ctx: UserRead) {
  const merchants = await ctx.db
    .query("merchants")
    .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
    .take(MERCHANT_READ_LIMIT);
  return await Promise.all(
    merchants.map(async ({ logoStorageId, ...m }) => ({
      ...m,
      resolvedLogoUrl: logoStorageId
        ? await ctx.storage.getUrl(logoStorageId)
        : (m.logoUrl ?? null),
    })),
  );
}
export async function readRules(ctx: UserRead) {
  const rules = await ctx.db
    .query("rules")
    .withIndex("by_userId_and_order", (q) => q.eq("userId", ctx.userId))
    .take(201);
  checkLimit(rules, 200);
  return rules;
}
export async function readRecurring(ctx: UserRead) {
  const recurring = await ctx.db
    .query("recurring")
    .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
    .take(501);
  checkLimit(recurring, 500);
  return recurring;
}
async function readPlanning(ctx: UserRead) {
  const [rules, recurring, savedReports] = await Promise.all([
    readRules(ctx),
    readRecurring(ctx),
    ctx.db
      .query("savedReports")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .take(101),
  ]);
  checkLimit(savedReports, 100);
  return { rules, recurring, savedReports };
}
export async function readWorkspace(ctx: UserRead) {
  const [
    profile,
    accounts,
    institutions,
    bridgeConnections,
    taxonomy,
    merchants,
    planning,
  ] = await Promise.all([
    readProfile(ctx),
    readAccounts(ctx),
    readInstitutions(ctx),
    readBridgeConnections(ctx),
    readTaxonomy(ctx),
    readMerchants(ctx),
    readPlanning(ctx),
  ]);
  return {
    profile,
    accounts,
    ...taxonomy,
    merchants,
    ...planning,
    institutions,
    bridgeConnections,
  };
}
/** The whole workspace in one read, for tests and one-off callers. */
export const metadata = userQuery({
  args: {},
  returns: v.object({
    profile: profileValidator,
    accounts: v.array(schema.doc("accounts")),
    groups: v.array(schema.doc("groups")),
    categories: v.array(schema.doc("categories")),
    merchants: v.array(merchantValidator),
    tags: v.array(schema.doc("tags")),
    rules: v.array(schema.doc("rules")),
    recurring: v.array(schema.doc("recurring")),
    savedReports: v.array(schema.doc("savedReports")),
    institutions: v.array(institutions),
    bridgeConnections: v.array(bridgeConnections),
  }),
  handler: readWorkspace,
});
export const profileSlice = userQuery({
  args: {},
  returns: profileValidator,
  handler: readProfile,
});
export const accountsSlice = userQuery({
  args: {},
  returns: v.array(schema.doc("accounts")),
  handler: readAccounts,
});
export const institutionsSlice = userQuery({
  args: {},
  returns: v.array(institutions),
  handler: readInstitutions,
});
export const bridgeConnectionsSlice = userQuery({
  args: {},
  returns: v.array(bridgeConnections),
  handler: readBridgeConnections,
});
export const taxonomySlice = userQuery({
  args: {},
  returns: taxonomyValidator,
  handler: readTaxonomy,
});
export const merchantsSlice = userQuery({
  args: {},
  returns: v.array(merchantValidator),
  handler: readMerchants,
});
export const planningSlice = userQuery({
  args: {},
  returns: planningValidator,
  handler: readPlanning,
});
export const initialize = userMutation({
  args: { name: v.optional(v.string()), sample: v.boolean() },
  returns: v.id("profiles"),
  handler: async (ctx, { name, sample }) => {
    const user = await ctx.db.get(ctx.userId);
    if (user?.isAnonymous && !sample)
      throw new ConvexError("Demo guests can only use fictional sample data.");
    const existing = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .unique();
    if (existing) return existing._id;
    if (
      (
        await ctx.db
          .query("accounts")
          .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
          .take(1)
      ).length ||
      (
        await ctx.db
          .query("transactions")
          .withIndex("by_userId_and_date", (q) => q.eq("userId", ctx.userId))
          .take(1)
      ).length ||
      (
        await ctx.db
          .query("plaidItems")
          .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
          .take(1)
      ).length
    )
      throw new ConvexError("Initialize an empty workspace first.");
    const id = await ctx.db.insert("profiles", {
      userId: ctx.userId,
      name: text(name ?? "My household"),
      demo: sample,
      reviewNew: true,
      allowPending: false,
      widgets: [
        "netWorth",
        "transactions",
        "recurring",
        "spending",
        "cashFlow",
        ...(sample ? ["creditScore"] : []),
      ],
    });
    const categories = await seedCategories(ctx);
    if (sample) await seedSample(ctx, categories);
    return id;
  },
});
export const balanceHistory = userQuery({
  args: {
    from: v.string(),
    to: v.string(),
    accountId: v.optional(v.id("accounts")),
  },
  returns: v.object({
    rows: v.array(schema.doc("balances")),
    complete: v.boolean(),
  }),
  handler: async (ctx, { from, to, accountId }) => {
    date(from);
    date(to);
    if (from > to || Date.parse(to) - Date.parse(from) > 10 * 366 * 86400000)
      throw new ConvexError("Choose a date range up to ten years.");
    if (accountId) await owned(ctx, accountId);
    const rows = accountId
      ? await ctx.db
          .query("balances")
          .withIndex("by_accountId_and_date", (q) =>
            q.eq("accountId", accountId).gte("date", from).lte("date", to),
          )
          .take(12001)
      : await ctx.db
          .query("balances")
          .withIndex("by_userId_and_date", (q) =>
            q.eq("userId", ctx.userId).gte("date", from).lte("date", to),
          )
          .take(12001);
    return { rows: rows.slice(0, 8000), complete: rows.length <= 8000 };
  },
});
/** Day count of an inclusive calendar range. */
const daysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(to + "T12:00:00Z") - Date.parse(from + "T12:00:00Z")) /
      86400000,
  ) + 1;
const shiftDay = (day: string, days: number) =>
  new Date(Date.parse(day + "T12:00:00Z") + days * 86400000)
    .toISOString()
    .slice(0, 10);
/**
 * Net worth over time, computed here so the client never receives thousands
 * of balance rows (Convex values hold at most 8,192 array items). Each point
 * sums the latest saved balance on or before that day for every open USD
 * account counted in net worth; card and loan balances subtract. Short ranges
 * read the rows in one pass; long or wide ranges sample every `stepDays` with
 * one index lookup per account, so the read cost stays bounded as history
 * grows. A day before any included account has a balance produces no point.
 */
export const netWorthHistory = userQuery({
  args: { from: v.string(), to: v.string() },
  returns: v.object({
    points: v.array(v.object({ date: v.string(), valueCents: v.number() })),
    /** Per-account balances aligned with `points`; null before its first balance. */
    series: v.array(
      v.object({
        accountId: v.id("accounts"),
        values: v.array(v.union(v.number(), v.null())),
      }),
    ),
    stepDays: v.number(),
  }),
  handler: async (ctx, { from, to }) => {
    date(from);
    date(to);
    if (from > to || Date.parse(to) - Date.parse(from) > 10 * 366 * 86400000)
      throw new ConvexError("Choose a date range up to ten years.");
    const all = await ctx.db
      .query("accounts")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .take(201);
    if (all.length > 200)
      throw new ConvexError("Net worth history supports up to 200 accounts.");
    const accounts = all.filter(
      (a) => !a.closed && !a.excludeNetWorth && a.currency === "USD",
    );
    const sign = new Map(
      accounts.map((a) => [
        a._id,
        a.kind === "credit" || a.kind === "loan" ? -1 : 1,
      ]),
    );
    const days = daysBetween(from, to);
    // Keep charts readable and payloads small: at most ~400 points per range.
    const displayStep = Math.max(1, Math.ceil(days / 400));
    if (!accounts.length)
      return { points: [], series: [], stepDays: displayStep };
    const series = new Map<Id<"accounts">, (number | null)[]>(
      accounts.map((a) => [a._id, []]),
    );
    const record = (balances: Map<Id<"accounts">, number>) => {
      for (const [id, values] of series) values.push(balances.get(id) ?? null);
    };
    const finish = (
      points: { date: string; valueCents: number }[],
      stepDays: number,
    ) => ({
      points,
      series: [...series].map(([accountId, values]) => ({ accountId, values })),
      stepDays,
    });
    const latestBefore = async (accountId: Id<"accounts">, day: string) =>
      await ctx.db
        .query("balances")
        .withIndex("by_accountId_and_date", (q) =>
          q.eq("accountId", accountId).lte("date", day),
        )
        .order("desc")
        .first();
    const sum = (balances: Map<Id<"accounts">, number>) => {
      let total = 0;
      for (const [id, cents] of balances) total += (sign.get(id) ?? 0) * cents;
      return total;
    };
    const fullReadBudget = 4000;
    const rows =
      days * accounts.length <= fullReadBudget
        ? await ctx.db
            .query("balances")
            .withIndex("by_userId_and_date", (q) =>
              q.eq("userId", ctx.userId).gte("date", from).lte("date", to),
            )
            .take(fullReadBudget + 1)
        : null;
    if (rows && rows.length <= fullReadBudget) {
      // One pass over the range, seeded with each account's balance before it.
      const balances = new Map<Id<"accounts">, number>();
      await Promise.all(
        accounts.map(async (a) => {
          const seed = await latestBefore(a._id, shiftDay(from, -1));
          if (seed) balances.set(a._id, seed.balanceCents);
        }),
      );
      const byDay = new Map<string, typeof rows>();
      for (const row of rows) {
        if (!sign.has(row.accountId)) continue;
        const list = byDay.get(row.date) ?? [];
        list.push(row);
        byDay.set(row.date, list);
      }
      const points: { date: string; valueCents: number }[] = [];
      for (let index = 0; index < days; index++) {
        const day = shiftDay(from, index);
        for (const row of byDay.get(day) ?? [])
          balances.set(row.accountId, row.balanceCents);
        const last = index === days - 1;
        if (balances.size && (index % displayStep === 0 || last)) {
          points.push({ date: day, valueCents: sum(balances) });
          record(balances);
        }
      }
      return finish(points, displayStep);
    }
    // Sample from the end so the newest day is always present.
    const lookupBudget = 1500;
    const stepDays = Math.max(
      displayStep,
      Math.ceil((days * accounts.length) / lookupBudget),
    );
    const samples: string[] = [];
    for (let day = to; day >= from; day = shiftDay(day, -stepDays))
      samples.push(day);
    samples.reverse();
    const sampled = await Promise.all(
      samples.map(async (day) => {
        const balances = new Map<Id<"accounts">, number>();
        await Promise.all(
          accounts.map(async (a) => {
            const row = await latestBefore(a._id, day);
            if (row) balances.set(a._id, row.balanceCents);
          }),
        );
        return { day, balances };
      }),
    );
    const points: { date: string; valueCents: number }[] = [];
    for (const { day, balances } of sampled) {
      if (!balances.size) continue;
      points.push({ date: day, valueCents: sum(balances) });
      record(balances);
    }
    return finish(points, stepDays);
  },
});
const accountFields = {
  name: v.string(),
  institution: v.string(),
  mask: v.string(),
  kind: accountKind,
  subtype: v.string(),
  balanceCents: v.number(),
  currency: v.string(),
  hidden: v.boolean(),
  excludeNetWorth: v.boolean(),
  closed: v.boolean(),
  availableCents: v.optional(v.number()),
  limitCents: v.optional(v.number()),
  statementCents: v.optional(v.number()),
  minimumCents: v.optional(v.number()),
  dueDate: v.optional(v.string()),
  statementDate: v.optional(v.string()),
  apy: v.optional(v.number()),
  paymentPlan: v.optional(
    v.union(v.literal("statement"), v.literal("minimum")),
  ),
};
const accountInput = v.object(accountFields);
export async function saveAccountForUser(
  ctx: UserMutationCtx & { agent?: AgentActor },
  { id, ...fields }: { id?: Id<"accounts"> } & Infer<typeof accountInput>,
  // Reuse the snapshot tool's duplicate lookup from this same mutation.
  existingAccounts?: readonly Doc<"accounts">[],
) {
  // An owner's edit to a value an assistant relayed makes it the owner's value.
  let ownerEditedValues = false;
  fields.name = text(fields.name);
  fields.institution = text(fields.institution);
  cents(fields.balanceCents);
  if (!/^[A-Z]{3}$/.test(fields.currency))
    throw new ConvexError("Enter a three-letter currency code.");
  if (fields.currency !== "USD")
    throw new ConvexError("Marten currently supports USD accounts.");
  if (fields.mask.length > 8)
    throw new ConvexError("Enter the last digits only.");
  if (fields.dueDate) date(fields.dueDate);
  if (fields.statementDate) date(fields.statementDate);
  for (const value of [
    fields.availableCents,
    fields.limitCents,
    fields.statementCents,
    fields.minimumCents,
  ])
    if (value !== undefined) cents(value);
  if (
    fields.apy !== undefined &&
    (!Number.isFinite(fields.apy) || fields.apy < 0 || fields.apy > 100)
  )
    throw new ConvexError("Enter a valid APY.");
  if (id) {
    const current = await owned(ctx, id);
    // SimpleFIN never reports an account type, so the owner may correct it.
    // Property is not a bank feed, so "asset" stays out of the correction.
    const simplefinType =
      !!current.simplefinConnectionId &&
      current.kind !== "asset" &&
      fields.kind !== "asset";
    const isDebt = (kind: Infer<typeof accountKind>) =>
      kind === "credit" || kind === "loan";
    // Marten stores debt as the amount owed, so moving an account across the
    // asset/debt line mirrors its balance and history instead of the sign convention.
    const mirrorBalances =
      simplefinType && isDebt(current.kind) !== isDebt(fields.kind);
    if (
      !current.manual &&
      (
        [
          "balanceCents",
          "kind",
          "institution",
          "currency",
          "subtype",
          "availableCents",
          "limitCents",
          "statementCents",
          "minimumCents",
          "dueDate",
          "statementDate",
          "apy",
        ] as const
      ).some(
        (key) =>
          !(simplefinType && (key === "kind" || key === "subtype")) &&
          key in fields &&
          fields[key] !== current[key],
      )
    )
      throw new ConvexError(
        "Your bank manages this account's balances and statement details.",
      );
    if (!current.manual) {
      if (mirrorBalances) {
        const accountId = current._id;
        const history = await ctx.db
          .query("balances")
          .withIndex("by_accountId_and_date", (q) =>
            q.eq("accountId", accountId),
          )
          .take(4001);
        if (history.length > 4000)
          throw new ConvexError(
            "This account has too much balance history to change its type here.",
          );
        for (const row of history)
          await ctx.db.patch(row._id, { balanceCents: -row.balanceCents });
        await ctx.db.patch(id, {
          ...fields,
          balanceCents: -current.balanceCents,
          // A card's due-date fields do not carry over from a cash account and vice versa.
          paymentPlan: isDebt(fields.kind) ? fields.paymentPlan : undefined,
          updatedAt: Date.now(),
        });
        return id;
      }
      await ctx.db.patch(id, fields);
      return id;
    }
    ownerEditedValues =
      !ctx.agent &&
      (
        [
          "balanceCents",
          "availableCents",
          "limitCents",
          "statementCents",
          "minimumCents",
          "dueDate",
          "statementDate",
        ] as const
      ).some((key) => fields[key] !== current[key]);
    await ctx.db.patch(id, {
      ...fields,
      apy: fields.apy,
      ...(ownerEditedValues ? { writtenBy: undefined } : {}),
      updatedAt: Date.now(),
    });
  } else {
    const accounts = existingAccounts ?? (await loadWorkspaceAccounts(ctx));
    if (accounts.length >= 200)
      throw new ConvexError("This workspace supports up to 200 accounts.");
    id = await ctx.db.insert("accounts", {
      ...fields,
      userId: ctx.userId,
      manual: true,
      updatedAt: Date.now(),
    });
  }
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const balance = await ctx.db
    .query("balances")
    .withIndex("by_accountId_and_date", (q) =>
      q.eq("accountId", id).eq("date", today),
    )
    .unique();
  if (balance)
    await ctx.db.patch(balance._id, {
      balanceCents: fields.balanceCents,
      ...(ownerEditedValues && balance.balanceCents !== fields.balanceCents
        ? { writtenBy: undefined }
        : {}),
    });
  else
    await ctx.db.insert("balances", {
      userId: ctx.userId,
      accountId: id,
      date: today,
      balanceCents: fields.balanceCents,
    });
  return id;
}
export const saveAccount = userMutation({
  args: { id: v.optional(v.id("accounts")), ...accountFields },
  returns: v.id("accounts"),
  handler: (ctx, args) => saveAccountForUser(ctx, args),
});
export const saveProfile = userMutation({
  args: {
    name: v.optional(v.string()),
    reviewNew: v.optional(v.boolean()),
    allowPending: v.optional(v.boolean()),
    investmentActivity: v.optional(v.boolean()),
    widgets: v.optional(v.array(v.string())),
    navigation: v.optional(v.array(navigationItem)),
    chartDefaults: v.optional(chartDefaults),
  },
  returns: v.null(),
  handler: async (ctx, fields) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .unique();
    if (!profile) throw new ConvexError("Set up your workspace first.");
    if (fields.name !== undefined) fields.name = text(fields.name);
    if (
      fields.widgets &&
      (fields.widgets.length > 20 ||
        fields.widgets.some(
          (w) => !(dashboardWidgetIds as readonly string[]).includes(w),
        ))
    )
      throw new ConvexError("Choose supported dashboard widgets.");
    if (fields.navigation) {
      const seen = new Set<string>();
      for (const item of fields.navigation) {
        if (
          !(navPageIds as readonly string[]).includes(item.id) ||
          seen.has(item.id)
        )
          throw new ConvexError("Choose supported navigation pages.");
        seen.add(item.id);
      }
      if (!fields.navigation.some((item) => item.visible))
        throw new ConvexError("Keep at least one page visible in navigation.");
    }
    await ctx.db.patch(profile._id, fields);
    return null;
  },
});
export const profileForUpload = userQuery({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .unique();
    if (!profile) throw new ConvexError("Set up your workspace first.");
    return null;
  },
});

export const saveProfileAvatar = userMutation({
  args: { preset: v.union(avatarPreset, v.null()) },
  returns: v.null(),
  handler: async (ctx, { preset }) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .unique();
    if (!profile) throw new ConvexError("Set up your workspace first.");
    await ctx.db.patch(profile._id, {
      avatarPreset: preset ?? undefined,
      photoStorageId: undefined,
    });
    if (profile.photoStorageId)
      await ctx.storage.delete(profile.photoStorageId);
    return null;
  },
});

export const storeProfilePhoto = internalMutation({
  args: { userId: v.id("users"), storageId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, { userId, storageId }) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .unique();
    if (!profile) throw new ConvexError("Set up your workspace first.");
    await ctx.db.patch(profile._id, {
      photoStorageId: storageId,
      avatarPreset: undefined,
    });
    if (profile.photoStorageId && profile.photoStorageId !== storageId)
      await ctx.storage.delete(profile.photoStorageId);
    return null;
  },
});

export const uploadProfilePhoto = userAction({
  args: { bytes: v.bytes(), contentType: v.string() },
  returns: v.null(),
  handler: async (ctx, { bytes, contentType }): Promise<null> => {
    await ctx.runQuery(api.workspace.profileForUpload, {});
    if (!bytes.byteLength || bytes.byteLength > 1024 * 1024)
      throw new ConvexError("Choose a cropped photo up to 1 MB.");
    const header = new Uint8Array(bytes);
    const jpeg =
      contentType === "image/jpeg" &&
      header[0] === 0xff &&
      header[1] === 0xd8 &&
      header[2] === 0xff;
    const png =
      contentType === "image/png" &&
      [137, 80, 78, 71, 13, 10, 26, 10].every(
        (byte, index) => header[index] === byte,
      );
    if (!jpeg && !png) throw new ConvexError("Choose a JPEG or PNG photo.");
    await ctx.runMutation(internal.providerSecurity.reserveMedia, {
      userId: ctx.userId,
      operation: "profilePhotoUpload",
    });
    // The action creates storage IDs; clients cannot attach someone else's file.
    const storageId = await ctx.storage.store(
      new Blob([bytes], { type: contentType }),
    );
    try {
      await ctx.runMutation(internal.workspace.storeProfilePhoto, {
        userId: ctx.userId,
        storageId,
      });
    } catch (error) {
      await ctx.storage.delete(storageId);
      throw error;
    }
    return null;
  },
});

export const saveReport = userMutation({
  args: {
    id: v.optional(v.id("savedReports")),
    accountId: v.optional(v.id("accounts")),
    categoryId: v.optional(v.id("categories")),
    merchantId: v.optional(v.id("merchants")),
    tagId: v.optional(v.id("tags")),
    stacked: v.optional(v.boolean()),
    name: v.string(),
    report: v.string(),
    groupBy: v.string(),
    chart: v.string(),
    from: v.string(),
    to: v.string(),
  },
  returns: v.id("savedReports"),
  handler: async (ctx, { id, ...fields }) => {
    if (fields.accountId) await owned(ctx, fields.accountId);
    if (fields.categoryId) await owned(ctx, fields.categoryId);
    if (fields.merchantId) await owned(ctx, fields.merchantId);
    if (fields.tagId) await owned(ctx, fields.tagId);
    fields.name = text(fields.name);
    date(fields.from);
    date(fields.to);
    if (fields.from > fields.to)
      throw new ConvexError("Choose a valid report date range.");
    if (
      !["spending", "income", "cashflow", "cashFlow"].includes(fields.report) ||
      !["category", "merchant", "group", "account", "month"].includes(
        fields.groupBy,
      ) ||
      !["bar", "line", "sankey", "pie", "donut", "treemap"].includes(
        fields.chart,
      )
    )
      throw new ConvexError("Choose a supported report type.");
    if (id) {
      await owned(ctx, id);
      await ctx.db.patch(id, {
        ...fields,
        accountId: fields.accountId,
        categoryId: fields.categoryId,
        merchantId: fields.merchantId,
        tagId: fields.tagId,
      });
      return id;
    }
    const reports = await ctx.db
      .query("savedReports")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .take(100);
    if (reports.length >= 100)
      throw new ConvexError("This workspace supports up to 100 saved reports.");
    return await ctx.db.insert("savedReports", {
      userId: ctx.userId,
      ...fields,
    });
  },
});
export const deleteReport = userMutation({
  args: { id: v.id("savedReports") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await owned(ctx, id);
    await ctx.db.delete(id);
    return null;
  },
});

export const importBalances = userMutation({
  args: {
    accountId: v.id("accounts"),
    rows: v.array(v.object({ date: v.string(), balanceCents: v.number() })),
  },
  returns: v.number(),
  handler: importBalancesForUser,
});
/** Saves one account's balance rows; shared by the dialog and the background job. */
export async function importBalancesForUser(
  ctx: UserMutationCtx,
  {
    accountId,
    rows,
  }: {
    accountId: Id<"accounts">;
    rows: { date: string; balanceCents: number }[];
  },
) {
  const account = await owned(ctx, accountId);
  if (rows.length > 100)
    throw new ConvexError("Import at most 100 balance rows per batch.");
  // Connected accounts keep today's provider snapshot and current balance;
  // older dates fill in history the provider never supplied.
  const today = new Date().toISOString().slice(0, 10);
  let updates = 0;
  for (const row of rows) {
    date(row.date);
    cents(row.balanceCents);
    if (row.date > today)
      throw new ConvexError("Balance history cannot be dated in the future.");
    if (!account.manual && row.date === today) continue;
    updates++;
    const existing = await ctx.db
      .query("balances")
      .withIndex("by_accountId_and_date", (q) =>
        q.eq("accountId", accountId).eq("date", row.date),
      )
      .unique();
    // An imported row replaces an assistant's value for that day; the
    // agent tool stamps its own rows again after this runs.
    if (existing)
      await ctx.db.patch(existing._id, {
        balanceCents: row.balanceCents,
        writtenBy: undefined,
      });
    else
      await ctx.db.insert("balances", {
        userId: ctx.userId,
        accountId,
        ...row,
      });
  }
  // A manually tracked account has no provider snapshot, so its newest
  // imported balance becomes the current balance unless a later day is
  // already saved. Otherwise a history-only account shows $0 forever.
  if (account.manual && rows.length) {
    const newest = rows.reduce((a, b) => (b.date > a.date ? b : a));
    const latest = await ctx.db
      .query("balances")
      .withIndex("by_accountId_and_date", (q) => q.eq("accountId", accountId))
      .order("desc")
      .first();
    if (latest && latest.date === newest.date)
      await ctx.db.patch(accountId, {
        balanceCents: latest.balanceCents,
        writtenBy: undefined,
        updatedAt: Date.now(),
      });
  }
  return updates;
}

/**
 * Stops syncing one account while the rest of its connection carries on. The
 * account, its balance and its history stay as a manual account. The first call
 * takes effect at once; repeat until `done` to unlink saved investments.
 */
export const detachAccount = userMutation({
  args: { accountId: v.id("accounts") },
  returns: v.object({ done: v.boolean(), updated: v.number() }),
  handler: async (ctx, { accountId }) => {
    const account = await owned(ctx, accountId);
    if (account.mergeState)
      throw new ConvexError(`Finish merging ${account.name} first.`);
    if (!account.manual) {
      if (!account.itemId && !account.simplefinConnectionId)
        throw new ConvexError("This account is not connected to a bank.");
      if (await isSyncing(ctx, account))
        throw new ConvexError(
          "This bank is syncing. Wait for it to finish, then try again.",
        );
      await stopAccountSync(ctx, account, "detached");
    } else if (!account.syncDetached)
      throw new ConvexError("This account is not connected to a bank.");
    return await releaseInvestments(ctx, account);
  },
});

function accountNetWorthValue(account: Doc<"accounts">) {
  if (account.closed || account.excludeNetWorth) return 0;
  return account.kind === "credit" || account.kind === "loan"
    ? -account.balanceCents
    : account.balanceCents;
}

async function mergeDetails(
  ctx: UserRead,
  source: Doc<"transactions">,
  target: Doc<"transactions">,
) {
  const notes =
    source.notes && source.notes !== target.notes
      ? [target.notes, source.notes].filter(Boolean).join("\n\n")
      : target.notes;
  const tagIds = unionTags(target.tagIds, source.tagIds);
  const receipts = (transactionId: Id<"transactions">) =>
    ctx.db
      .query("attachments")
      .withIndex("by_transactionId", (q) =>
        q.eq("transactionId", transactionId),
      )
      .take(TRANSACTION_LIMITS.receipts + 1);
  const [attachments, kept] = await Promise.all([
    receipts(source._id),
    receipts(target._id),
  ]);
  const attachmentCount = attachments.length + kept.length;
  let blockReason: string | undefined;
  if (notes.length > TRANSACTION_LIMITS.notes)
    blockReason = "Shorten the combined notes to 10,000 characters or fewer.";
  else if (tagIds.length > TRANSACTION_LIMITS.tags)
    blockReason = "Reduce the combined tags to 30 or fewer.";
  else if (attachmentCount > TRANSACTION_LIMITS.receipts)
    blockReason = "Reduce the combined receipts to 20 or fewer.";
  if (blockReason)
    blockReason = `${source.originalName} (${source.date}): ${blockReason}`;
  return { notes, tagIds, attachments, attachmentCount, blockReason };
}

/**
 * Read-only summary of what merging `sourceId` into `targetId` will move,
 * combine, and remove, so the owner can review duplicates before confirming.
 */
export const previewAccountMerge = userQuery({
  args: { sourceId: v.id("accounts"), targetId: v.id("accounts") },
  returns: v.object({
    eligible: v.boolean(),
    blockReason: v.optional(v.string()),
    transactionsToMove: v.number(),
    duplicateTransactions: v.number(),
    pendingDropped: v.number(),
    capped: v.boolean(),
    holdingsConflict: v.boolean(),
    netWorthImpactCents: v.number(),
    sameInstitutionAndMask: v.boolean(),
    bothActiveSameConnection: v.boolean(),
  }),
  handler: async (ctx, { sourceId, targetId }) => {
    const [source, target] = await Promise.all([
      owned(ctx, sourceId),
      owned(ctx, targetId),
    ]);
    const check = await accountMergeEligibility(ctx, source, target);
    const sameInstitutionAndMask =
      source.institution.trim().toLowerCase() ===
        target.institution.trim().toLowerCase() &&
      (!source.mask || !target.mask || source.mask === target.mask);
    const netWorthImpactCents = -accountNetWorthValue(source);
    const { bothActiveSameConnection } = check;
    if (check.blockReason)
      return {
        eligible: false,
        blockReason: check.blockReason,
        transactionsToMove: 0,
        duplicateTransactions: 0,
        pendingDropped: 0,
        capped: false,
        holdingsConflict: false,
        netWorthImpactCents,
        sameInstitutionAndMask,
        bothActiveSameConnection,
      };
    const [plan, sourceTxs, sourceHoldings] = await Promise.all([
      mergePlan(ctx, source, target, check.targetActive),
      ctx.db
        .query("transactions")
        .withIndex("by_userId_and_accountId_and_date", (q) =>
          q.eq("userId", ctx.userId).eq("accountId", sourceId),
        )
        .take(501),
      ctx.db
        .query("investmentHoldings")
        .withIndex("by_userId_and_accountId", (q) =>
          q.eq("userId", ctx.userId).eq("accountId", sourceId),
        )
        .take(1),
    ]);
    const capped = sourceTxs.length > 500;
    const rows = sourceTxs.slice(0, 500);
    const claimedTargets = new Set<string>();
    let blockReason: string | undefined;
    let transactionsToMove = 0,
      duplicateTransactions = 0,
      pendingDropped = 0;
    for (const row of rows) {
      let outcome: "dropped" | "matched" | "moved" = "moved";
      if (await isStalePending(ctx, row, plan.dropPending)) outcome = "dropped";
      else {
        const match = await findMergeMatch(
          ctx,
          row,
          sourceId,
          targetId,
          claimedTargets,
        );
        if (match) {
          blockReason ??= (await mergeDetails(ctx, row, match)).blockReason;
          claimedTargets.add(match._id);
          outcome = "matched";
        }
      }
      // Purchases the bank withdrew follow the merge but are not shown anywhere.
      if (row.removedFromBank) continue;
      if (outcome === "dropped") pendingDropped++;
      else if (outcome === "matched") duplicateTransactions++;
      else transactionsToMove++;
    }
    return {
      eligible: !blockReason,
      blockReason,
      transactionsToMove,
      duplicateTransactions,
      pendingDropped,
      capped,
      holdingsConflict: sourceHoldings.length > 0 && plan.targetHadHoldings,
      netWorthImpactCents,
      sameInstitutionAndMask,
      bothActiveSameConnection,
    };
  },
});

/**
 * Folds a duplicate account into another open account of the same type, in
 * bounded steps the client repeats until `done`. The first step stops the
 * duplicate syncing and records the merge's rules, so an interrupted merge can
 * only be finished the way it began. Matching spreadsheet or synced duplicates combine one-to-one while
 * preserving user edits, notes, tags, and receipts; unique history moves over.
 */
export const mergeAccounts = userMutation({
  args: { sourceId: v.id("accounts"), targetId: v.id("accounts") },
  returns: v.object({
    done: v.boolean(),
    moved: v.number(),
    matched: v.number(),
  }),
  handler: async (ctx, { sourceId, targetId }) => {
    const source = await owned(ctx, sourceId),
      target = await owned(ctx, targetId);
    const check = await accountMergeEligibility(ctx, source, target);
    if (check.blockReason) throw new ConvexError(check.blockReason);
    const plan = await mergePlan(ctx, source, target, check.targetActive);
    if (!source.mergeState) {
      await stopAccountSync(ctx, source, "merged");
      await ctx.db.patch(sourceId, { mergeState: plan });
    }
    let moved = 0,
      matched = 0;
    const transactions = await ctx.db
      .query("transactions")
      .withIndex("by_userId_and_accountId_and_date", (q) =>
        q.eq("userId", ctx.userId).eq("accountId", sourceId),
      )
      .take(40);
    const claimedTargets = new Set<string>();
    const verified = createVerifiedRefs();
    const merchantDeltas: MerchantCountDeltas = new Map();
    for (const row of transactions) {
      // Stale pending authorizations from a retired copy should not linger
      // alongside a live connected account.
      if (await isStalePending(ctx, row, plan.dropPending)) {
        const activity = await ctx.db
          .query("activity")
          .withIndex("by_transactionId", (q) => q.eq("transactionId", row._id))
          .take(100);
        for (const entry of activity) await ctx.db.delete(entry._id);
        if (!row.removedFromBank)
          await changeMerchantCount(ctx, row.merchantId, null, merchantDeltas);
        await ctx.db.delete(row._id);
        matched++;
        continue;
      }
      const synced = await findMergeMatch(
        ctx,
        row,
        sourceId,
        targetId,
        claimedTargets,
      );
      if (!synced) {
        await ctx.db.patch(row._id, {
          accountId: targetId,
          mergeSourceId: sourceId,
          // The retired feed's IDs must never update or remove kept history.
          plaidTransactionId: undefined,
          pendingTransactionId: undefined,
          simplefinTransactionId: undefined,
          updatedAt: Date.now(),
        });
        moved++;
        continue;
      }
      claimedTargets.add(synced._id);
      const details = await mergeDetails(ctx, row, synced);
      if (details.blockReason) throw new ConvexError(details.blockReason);
      const editedFields = [...synced.editedFields];
      const patch: Partial<TransactionFields> = {
        tagIds: details.tagIds,
        reviewed: synced.reviewed || row.reviewed,
      };
      if (details.notes !== synced.notes) {
        patch.notes = details.notes;
        if (!editedFields.includes("notes")) editedFields.push("notes");
      }
      // Preserve user edits from the removed copy when the kept copy is untouched.
      if (
        !editedFields.includes("categoryId") &&
        (row.source === "csv" || row.editedFields.includes("categoryId"))
      ) {
        patch.categoryId = row.categoryId;
        editedFields.push("categoryId");
      }
      if (
        !editedFields.includes("merchantId") &&
        row.editedFields.includes("merchantId")
      ) {
        patch.merchantId = row.merchantId;
        editedFields.push("merchantId");
      }
      if (!editedFields.includes("hidden") && row.hidden) {
        patch.hidden = true;
        editedFields.push("hidden");
      }
      if (
        !synced.splits.length &&
        row.splits.length &&
        row.splits.reduce((sum, s) => sum + s.amountCents, 0) ===
          synced.amountCents
      ) {
        patch.splits = row.splits;
        if (!editedFields.includes("splits")) editedFields.push("splits");
      }
      for (const attachment of details.attachments)
        await ctx.db.patch(attachment._id, { transactionId: synced._id });
      for (;;) {
        const activity = await ctx.db
          .query("activity")
          .withIndex("by_transactionId", (q) => q.eq("transactionId", row._id))
          .take(100);
        if (!activity.length) break;
        for (const entry of activity)
          await ctx.db.patch(entry._id, { transactionId: synced._id });
      }
      const merged = { ...synced, ...patch };
      await ctx.db.patch(synced._id, {
        referenceCommit: ctx.db.vars.commitTs,
        ...patch,
        editedFields,
        mergeSourceId: sourceId,
        ...(row.importKey && !synced.importKey
          ? { importKey: row.importKey }
          : {}),
        attachmentCount: details.attachmentCount || undefined,
        updatedAt: Date.now(),
        searchText: await refreshSearch(ctx, merged, verified),
      });
      if (patch.merchantId && patch.merchantId !== synced.merchantId)
        await changeMerchantCount(
          ctx,
          synced.merchantId,
          patch.merchantId,
          merchantDeltas,
        );
      if (!row.removedFromBank)
        await changeMerchantCount(ctx, row.merchantId, null, merchantDeltas);
      await ctx.db.delete(row._id);
      matched++;
    }
    await flushMerchantCountDeltas(ctx, merchantDeltas);
    if (transactions.length) return { done: false, moved, matched };
    const balances = await ctx.db
      .query("balances")
      .withIndex("by_accountId_and_date", (q) => q.eq("accountId", sourceId))
      .take(100);
    for (const row of balances) {
      const existing = await ctx.db
        .query("balances")
        .withIndex("by_accountId_and_date", (q) =>
          q.eq("accountId", targetId).eq("date", row.date),
        )
        .unique();
      // The target's own snapshot for a day is authoritative.
      if (existing) await ctx.db.delete(row._id);
      else await ctx.db.patch(row._id, { accountId: targetId });
      moved++;
    }
    if (balances.length) return { done: false, moved, matched };
    for (const table of ["recurring", "savedReports"] as const) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
        .take(500);
      for (const row of rows)
        if (row.accountId === sourceId)
          await ctx.db.patch(row._id, { accountId: targetId });
    }
    // Rewrite account conditions in rules so automation follows the surviving account.
    const rules = await ctx.db
      .query("rules")
      .withIndex("by_userId_and_order", (q) => q.eq("userId", ctx.userId))
      .take(201);
    for (const rule of rules) {
      if (
        rule.conditions.some(
          (condition) =>
            condition.field === "account" && condition.value === sourceId,
        )
      )
        await ctx.db.patch(rule._id, {
          conditions: rule.conditions.map((condition) =>
            condition.field === "account" && condition.value === sourceId
              ? { ...condition, value: targetId }
              : condition,
          ),
        });
    }
    // Never combine two holdings snapshots (that would double positions). The
    // kept account's own positions win, whether it had them before the merge or
    // a sync delivered them part way through.
    const targetHasHoldings =
      plan.targetHadHoldings ||
      !!(await ctx.db
        .query("investmentHoldings")
        .withIndex("by_userId_and_accountId", (q) =>
          q.eq("userId", ctx.userId).eq("accountId", targetId),
        )
        .filter((q) =>
          q.or(
            q.neq(q.field("itemId"), undefined),
            q.neq(q.field("simplefinConnectionId"), undefined),
          ),
        )
        .first());
    const holdings = await ctx.db
      .query("investmentHoldings")
      .withIndex("by_userId_and_accountId", (q) =>
        q.eq("userId", ctx.userId).eq("accountId", sourceId),
      )
      .take(100);
    for (const row of holdings) {
      if (targetHasHoldings) await ctx.db.delete(row._id);
      else
        await ctx.db.patch(row._id, {
          accountId: targetId,
          itemId: undefined,
          simplefinConnectionId: undefined,
        });
    }
    // Never split a day. Moved trades would look like original target copies
    // when the next batch compares the remaining trades from that day.
    const events: Doc<"investmentTransactions">[] = [];
    for await (const row of ctx.db
      .query("investmentTransactions")
      .withIndex("by_userId_and_accountId_and_date", (q) =>
        q.eq("userId", ctx.userId).eq("accountId", sourceId),
      )) {
      if (events.length >= 100) {
        if (row.date !== events.at(-1)?.date) break;
        if (row.date !== events[0].date) {
          // Leave the partial day for a fresh batch with its full write budget.
          while (events.at(-1)?.date === row.date) events.pop();
          break;
        }
      }
      events.push(row);
    }
    if (events.length) {
      const free = new Map<string, number>();
      const providerIds = new Set<string>();
      for await (const row of ctx.db
        .query("investmentTransactions")
        .withIndex("by_userId_and_accountId_and_date", (q) =>
          q
            .eq("userId", ctx.userId)
            .eq("accountId", targetId)
            .gte("date", events[0].date)
            .lte("date", events[events.length - 1].date),
        )) {
        if (row.removed) continue;
        providerIds.add(row.providerTransactionId);
        const key = investmentEventKey(row);
        free.set(key, (free.get(key) ?? 0) + 1);
      }
      // Claim exact IDs before using the fallback for rotated provider IDs.
      events.sort(
        (a, b) =>
          Number(providerIds.has(b.providerTransactionId)) -
          Number(providerIds.has(a.providerTransactionId)),
      );
      for (const row of events) {
        const key = investmentEventKey(row);
        const copies = free.get(key) ?? 0;
        if (copies) {
          free.set(key, copies - 1);
          await ctx.db.delete(row._id);
        } else
          await ctx.db.patch(row._id, {
            accountId: targetId,
            itemId: undefined,
          });
      }
    }
    if (holdings.length || events.length)
      return { done: false, moved, matched };
    await ctx.db.delete(sourceId);
    return { done: true, moved, matched };
  },
});

// The UI asks for explicit confirmation before calling this destructive demo reset.
export const clearSample = userMutation({
  args: {},
  returns: v.object({ done: v.boolean(), deleted: v.number() }),
  handler: async (ctx) => {
    const user = await ctx.db.get(ctx.userId);
    if (user?.isAnonymous)
      throw new ConvexError(
        "Exit the demo and sign in to set up your own finances.",
      );
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .unique();
    if (!profile) return { done: true, deleted: 0 };
    if (!profile.demo)
      throw new ConvexError("Only a sample workspace can be reset this way.");
    if (!profile.clearingAt)
      await ctx.db.patch(profile._id, { clearingAt: Date.now() });
    if (
      (
        await ctx.db
          .query("plaidItems")
          .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
          .take(1)
      ).length
    )
      throw new ConvexError(
        "Disconnect all banks before resetting sample data.",
      );
    const rules = await ctx.db
      .query("rules")
      .withIndex("by_userId_and_order", (q) => q.eq("userId", ctx.userId))
      .take(100);
    if (rules.length) {
      for (const rule of rules) await ctx.db.delete(rule._id);
      return { done: false, deleted: rules.length };
    }
    const aliases = await ctx.db
      .query("merchantAliases")
      .withIndex("by_userId_and_normalizedName", (q) =>
        q.eq("userId", ctx.userId),
      )
      .take(100);
    if (aliases.length) {
      for (const row of aliases) await ctx.db.delete(row._id);
      return { done: false, deleted: aliases.length };
    }
    for (const table of [
      "importJobs",
      "forecastScenarios",
      "investmentHoldings",
      "investmentTransactions",
      "investmentSecurities",
      "investmentSyncStates",
      "attachments",
      "uploads",
      "activity",
      "recurring",
      "savedReports",
      "tags",
      "merchants",
      "categories",
      "groups",
      "accounts",
    ] as const) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
        .take(100);
      if (!rows.length) continue;
      for (const row of rows) {
        if (
          "storageId" in row &&
          row.storageId &&
          (await ctx.db.system.get("_storage", row.storageId))
        )
          await ctx.storage.delete(row.storageId);
        if ("logoStorageId" in row && row.logoStorageId)
          await ctx.storage.delete(row.logoStorageId);
        await ctx.db.delete(row._id);
      }
      return { done: false, deleted: rows.length };
    }
    for (const table of [
      "transactions",
      "balances",
      "recurringPayments",
      "creditScores",
    ] as const) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_userId_and_date", (q) => q.eq("userId", ctx.userId))
        .take(100);
      if (!rows.length) continue;
      for (const row of rows) await ctx.db.delete(row._id);
      return { done: false, deleted: rows.length };
    }
    if (profile.photoStorageId)
      await ctx.storage.delete(profile.photoStorageId);
    await ctx.db.delete(profile._id);
    return { done: true, deleted: 1 };
  },
});

// Tables emptied by clearWorkspace, grouped by the index whose first field is
// userId. Preferences, reminders, assistant grants and the profile are kept.
const clearedByUserId = [
  "importJobs",
  "forecastScenarios",
  "investmentHoldings",
  "investmentTransactions",
  "investmentSecurities",
  "investmentSyncStates",
  "attachments",
  "uploads",
  "activity",
  "recurring",
  "savedReports",
  "tags",
  "merchants",
  "categories",
  "groups",
  "accounts",
  "simplefinConnections",
] as const;
const clearedByUserIdAndDate = [
  "transactions",
  "balances",
  "recurringPayments",
  "creditScores",
] as const;
const CLEAR_CONFIRMATION = "CLEAR";
/**
 * Start over without leaving. Removes every account, transaction, receipt,
 * category, merchant, rule, tag, recurring item, report, credit score,
 * forecast and bank connection, then restores the default categories. The
 * sign-in, name, photo and preferences stay. Runs in batches: call until done.
 */
export const clearWorkspace = userMutation({
  args: { confirmation: v.string() },
  returns: v.object({ done: v.boolean(), deleted: v.number() }),
  handler: async (ctx, { confirmation }) => {
    const user = await ctx.db.get(ctx.userId);
    if (!user || user.isAnonymous)
      throw new ConvexError(
        "Exit the demo and sign in before clearing a workspace.",
      );
    if (confirmation !== CLEAR_CONFIRMATION)
      throw new ConvexError(`Type ${CLEAR_CONFIRMATION} to confirm.`);
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .unique();
    if (!profile) throw new ConvexError("Set up your workspace first.");
    if (profile.deletionRequestedAt)
      throw new ConvexError("This account is already being deleted.");
    if (!profile.clearingAt)
      await ctx.db.patch(profile._id, { clearingAt: Date.now() });
    // Bank access at Plaid is revoked as the connection rows go. SimpleFIN
    // keeps no server-side grant; its access URL simply leaves with the row.
    const items = await ctx.db
      .query("plaidItems")
      .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
      .take(20);
    if (items.length) {
      for (const item of items) {
        if (item.status !== "disconnected")
          await ctx.scheduler.runAfter(
            0,
            internal.workspace.revokePlaidAccess,
            {
              accessToken: item.accessToken,
              environment: item.environment,
            },
          );
        await ctx.db.delete(item._id);
      }
      return { done: false, deleted: items.length };
    }
    const rules = await ctx.db
      .query("rules")
      .withIndex("by_userId_and_order", (q) => q.eq("userId", ctx.userId))
      .take(100);
    if (rules.length) {
      for (const rule of rules) await ctx.db.delete(rule._id);
      return { done: false, deleted: rules.length };
    }
    const deliveries = await ctx.db
      .query("reminderDeliveries")
      .withIndex("by_userId_and_channel_and_occurrenceKey", (q) =>
        q.eq("userId", ctx.userId),
      )
      .take(100);
    if (deliveries.length) {
      for (const row of deliveries) await ctx.db.delete(row._id);
      return { done: false, deleted: deliveries.length };
    }
    const aliases = await ctx.db
      .query("merchantAliases")
      .withIndex("by_userId_and_normalizedName", (q) =>
        q.eq("userId", ctx.userId),
      )
      .take(100);
    if (aliases.length) {
      for (const row of aliases) await ctx.db.delete(row._id);
      return { done: false, deleted: aliases.length };
    }
    for (const table of clearedByUserId) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_userId", (q) => q.eq("userId", ctx.userId))
        .take(100);
      if (!rows.length) continue;
      for (const row of rows) {
        if (
          "storageId" in row &&
          row.storageId &&
          (await ctx.db.system.get("_storage", row.storageId))
        )
          await ctx.storage.delete(row.storageId);
        if ("logoStorageId" in row && row.logoStorageId)
          await ctx.storage.delete(row.logoStorageId);
        await ctx.db.delete(row._id);
      }
      return { done: false, deleted: rows.length };
    }
    for (const table of clearedByUserIdAndDate) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_userId_and_date", (q) => q.eq("userId", ctx.userId))
        .take(100);
      if (!rows.length) continue;
      for (const row of rows) await ctx.db.delete(row._id);
      return { done: false, deleted: rows.length };
    }
    // Everything is gone: a fresh workspace gets its default categories back so
    // the next import or manual entry has somewhere to land.
    await ctx.db.patch(profile._id, { demo: false, clearingAt: undefined });
    await seedCategories(ctx);
    return { done: true, deleted: 0 };
  },
});
/** Best-effort revocation; the token was already erased with its row. */
export const revokePlaidAccess = internalAction({
  args: {
    accessToken: v.string(),
    environment: v.union(v.literal("sandbox"), v.literal("production")),
  },
  returns: v.null(),
  handler: async (_ctx, { accessToken, environment }) => {
    try {
      await plaidRequest(
        "/item/remove",
        { access_token: accessToken },
        environment,
      );
    } catch (error) {
      console.warn(
        "Clear workspace: Plaid revocation failed",
        error instanceof Error ? error.message : error,
      );
    }
    return null;
  },
});
