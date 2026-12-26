import { defineSchema, defineTable } from "convex/server";
import { authTables } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { forecastInputs } from "./lib/forecastValidators";
import { creditScoreFields } from "./lib/creditScores";
import {
  securityFields,
  positionFields,
  investmentEventFields,
} from "./lib/investmentData";
import {
  accountKind,
  recurringFields,
  statementReminderFields,
  agentWriter,
  kind,
  ruleFields,
  transactionFields,
  split,
  avatarPreset,
} from "./validators";
import { chartDefaults } from "./lib/chartDefaults";
import { bankProvider, connectionAttention } from "./lib/bankProviders";
import { navigationItem } from "./lib/navigation";
const owner = { userId: v.id("users") };
const agentChange = v.object({
  target: v.string(),
  field: v.string(),
  before: v.union(v.string(), v.null()),
  after: v.union(v.string(), v.null()),
});
export default defineSchema({
  ...authTables,
  users: authTables.users.index("by_isAnonymous", ["isAnonymous"]),
  agentPreferences: defineTable({
    ...owner,
    browserEnabled: v.boolean(),
    browserAllowEdits: v.boolean(),
    updatedAt: v.number(),
  }).index("by_userId", ["userId"]),
  agentAuthorizationRequests: defineTable({
    requestHash: v.string(),
    clientId: v.string(),
    clientName: v.string(),
    redirectUri: v.string(),
    challenge: v.string(),
    scopes: v.array(v.string()),
    resource: v.string(),
    issuer: v.string(),
    state: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
    codeHash: v.optional(v.string()),
    grantId: v.optional(v.id("agentGrants")),
    completedAt: v.optional(v.number()),
    redeemedAt: v.optional(v.number()),
  })
    .index("by_requestHash", ["requestHash"])
    .index("by_codeHash", ["codeHash"])
    .index("by_expiresAt", ["expiresAt"]),
  agentGrants: defineTable({
    ...owner,
    clientId: v.string(),
    clientName: v.string(),
    scopes: v.array(v.string()),
    resource: v.string(),
    issuer: v.string(),
    createdAt: v.number(),
    // The current deadline. "idle" grants move it forward when used;
    // "untilRevoked" stores AGENT_NEVER. Absent lifetime = legacy fixed grant.
    expiresAt: v.number(),
    lifetime: v.optional(
      v.union(v.literal("idle"), v.literal("fixed"), v.literal("untilRevoked")),
    ),
    // "key" grants are personal access keys created in Settings, not OAuth.
    credential: v.optional(v.union(v.literal("oauth"), v.literal("key"))),
    revokedAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_userId", ["userId"])
    .index("by_clientId", ["clientId"])
    .index("by_expiresAt", ["expiresAt"]),
  agentTokens: defineTable({
    grantId: v.id("agentGrants"),
    tokenHash: v.string(),
    kind: v.union(v.literal("access"), v.literal("refresh"), v.literal("key")),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    // Access tokens narrowed by a refresh `scope`; the grant keeps its scopes.
    scopes: v.optional(v.array(v.string())),
    // Fresh pairs issued for this used refresh token inside its retry grace.
    graceReuses: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_grantId", ["grantId"])
    .index("by_expiresAt", ["expiresAt"]),
  // RFC 7591 dynamically registered public clients. Only what authorization
  // needs is kept; unused registrations are removed by a daily sweep.
  agentClients: defineTable({
    clientId: v.string(),
    clientName: v.string(),
    redirectUris: v.array(v.string()),
    createdAt: v.number(),
  })
    .index("by_clientId", ["clientId"])
    .index("by_createdAt", ["createdAt"]),
  agentActivity: defineTable({
    ...owner,
    grantId: v.optional(v.id("agentGrants")),
    tool: v.string(),
    source: v.union(v.literal("browser"), v.literal("mcp")),
    readOnly: v.boolean(),
    success: v.boolean(),
    createdAt: v.number(),
    // The connection's display name when the call ran, kept after revocation.
    connection: v.optional(v.string()),
    // What a write changed: one plain line, counts, and a bounded list of
    // before/after values (text truncated; ids, names and amounts only).
    summary: v.optional(v.string()),
    counts: v.optional(v.record(v.string(), v.number())),
    changes: v.optional(v.array(agentChange)),
    changesTruncated: v.optional(v.boolean()),
  })
    .index("by_userId", ["userId"])
    .index("by_createdAt", ["createdAt"]),
  creditScores: defineTable({
    ...owner,
    ...creditScoreFields,
    writtenBy: v.optional(agentWriter),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_and_date", ["userId", "date"])
    .index("by_userId_and_bureau_and_model_and_date", [
      "userId",
      "bureau",
      "model",
      "date",
    ]),
  forecastScenarios: defineTable({
    ...owner,
    name: v.string(),
    inputs: forecastInputs,
    revision: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_userId", ["userId"]),
  resetEmailLimits: defineTable({
    email: v.string(),
    lastSentAt: v.number(),
    windowStartedAt: v.number(),
    requests: v.number(),
  }).index("by_email", ["email"]),
  reminderPreferences: defineTable({
    ...owner,
    emailEnabled: v.boolean(),
    verifiedEmail: v.optional(v.string()),
    daysBefore: v.number(),
    timeMinutes: v.number(),
    timeZone: v.string(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_emailEnabled", ["emailEnabled"]),
  reminderEmailVerifications: defineTable({
    ...owner,
    purpose: v.optional(v.literal("plaid")),
    email: v.string(),
    codeHash: v.string(),
    expiresAt: v.number(),
    sentAt: v.number(),
    attempts: v.number(),
    windowStartedAt: v.number(),
    requests: v.number(),
  }).index("by_userId", ["userId"]),
  reminderDeliveries: defineTable({
    ...owner,
    occurrenceKey: v.string(),
    dueDate: v.string(),
    channel: v.union(v.literal("browser"), v.literal("email")),
    status: v.union(
      v.literal("claimed"),
      v.literal("sent"),
      v.literal("failed"),
      v.literal("canceled"),
    ),
    batchId: v.string(),
    claimedAt: v.number(),
    completedAt: v.optional(v.number()),
  })
    .index("by_userId_and_channel_and_occurrenceKey", [
      "userId",
      "channel",
      "occurrenceKey",
    ])
    .index("by_userId_and_channel_and_claimedAt", [
      "userId",
      "channel",
      "claimedAt",
    ])
    .index("by_dueDate", ["dueDate"]),
  profiles: defineTable({
    ...owner,
    name: v.string(),
    photoStorageId: v.optional(v.id("_storage")),
    avatarPreset: v.optional(avatarPreset),
    demo: v.boolean(),
    reviewNew: v.boolean(),
    allowPending: v.boolean(),
    // Whether trades, dividends and sweeps from investment accounts are imported
    // as transactions. Off (the default) keeps brokerage activity to balances
    // and holdings so a share purchase never reads as spending.
    investmentActivity: v.optional(v.boolean()),
    widgets: v.array(v.string()),
    navigation: v.optional(v.array(navigationItem)),
    chartDefaults: v.optional(chartDefaults),
    // Set when the owner asked to delete the account; the scheduled sweep in
    // accountDeletion.ts is emptying every table and will remove the sign-in last.
    deletionRequestedAt: v.optional(v.number()),
    clearingAt: v.optional(v.number()),
  }).index("by_userId", ["userId"]),
  // One connection per user and provider. Legacy simplefin table/field names
  // remain for persisted IDs; absent provider means SimpleFIN. accessUrl holds
  // the server-only credential (an API key for Lunch Flow).
  simplefinConnections: defineTable({
    ...owner,
    provider: v.optional(bankProvider),
    accessUrl: v.string(),
    host: v.string(),
    status: v.union(
      v.literal("connected"),
      v.literal("syncing"),
      v.literal("error"),
      v.literal("disconnected"),
    ),
    syncVersion: v.number(),
    syncLease: v.optional(v.number()),
    syncedAt: v.optional(v.number()),
    error: v.optional(v.string()),
    attention: v.optional(connectionAttention),
    warning: v.optional(v.string()),
    providerErrors: v.optional(v.array(v.string())),
    fromDate: v.optional(v.string()),
    toDate: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_status_and_syncedAt", ["status", "syncedAt"]),
  accounts: defineTable({
    ...owner,
    importName: v.optional(v.string()),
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
    manual: v.boolean(),
    updatedAt: v.number(),
    itemId: v.optional(v.id("plaidItems")),
    plaidAccountId: v.optional(v.string()),
    previousPlaidAccountIds: v.optional(v.array(v.string())),
    reconciledAt: v.optional(v.number()),
    // Stamped only by a bank sync, never by a manual edit.
    lastSyncedAt: v.optional(v.number()),
    // Whether the latest sync returned this account. Absent means unknown.
    presentInLastSync: v.optional(v.boolean()),
    // The owner stopped syncing this account; only an explicit resume or
    // mapping may connect it again.
    syncDetached: v.optional(v.boolean()),
    detachedItemId: v.optional(v.id("plaidItems")),
    detachedProvider: v.optional(bankProvider),
    // Decisions fixed on a merge's first batch, so later batches (and a merge
    // resumed after an interruption) follow the same rules.
    mergeState: v.optional(
      v.object({
        targetId: v.id("accounts"),
        dropPending: v.boolean(),
        targetHadHoldings: v.boolean(),
        startedAt: v.number(),
      }),
    ),
    simplefinConnectionId: v.optional(v.id("simplefinConnections")),
    simplefinAccountId: v.optional(v.string()),
    bankProvider: v.optional(bankProvider),
    connectionProvider: v.optional(v.string()),
    simplefinImportFromDate: v.optional(v.string()),
    simplefinUpdatedAt: v.optional(v.number()),
    logoUrl: v.optional(v.string()),
    availableCents: v.optional(v.number()),
    limitCents: v.optional(v.number()),
    statementCents: v.optional(v.number()),
    minimumCents: v.optional(v.number()),
    dueDate: v.optional(v.string()),
    statementDate: v.optional(v.string()),
    statementPaidDate: v.optional(v.string()),
    // How the upcoming card/loan payment is planned: the full statement (default) or the minimum.
    paymentPlan: v.optional(
      v.union(v.literal("statement"), v.literal("minimum")),
    ),
    statementReminder: v.optional(
      v.object({
        ...statementReminderFields,
        updatedAt: v.number(),
        writtenBy: v.optional(agentWriter),
      }),
    ),
    apy: v.optional(v.number()),
    // Set when an AI connection last wrote this manual account's balance or
    // statement; cleared when the owner edits those values.
    writtenBy: v.optional(agentWriter),
  })
    .index("by_userId", ["userId"])
    .index("by_itemId", ["itemId"])
    .index("by_simplefinConnectionId", ["simplefinConnectionId"])
    .index("by_simplefinConnectionId_and_simplefinAccountId", [
      "simplefinConnectionId",
      "simplefinAccountId",
    ])
    .index("by_userId_and_plaidAccountId", ["userId", "plaidAccountId"]),
  balances: defineTable({
    ...owner,
    accountId: v.id("accounts"),
    date: v.string(),
    balanceCents: v.number(),
    writtenBy: v.optional(agentWriter),
  })
    .index("by_userId_and_date", ["userId", "date"])
    .index("by_accountId_and_date", ["accountId", "date"]),
  groups: defineTable({
    ...owner,
    name: v.string(),
    kind,
    order: v.number(),
  }).index("by_userId", ["userId"]),
  categories: defineTable({
    ...owner,
    verificationCursor: v.optional(v.string()),
    importName: v.optional(v.string()),
    groupId: v.id("groups"),
    name: v.string(),
    emoji: v.string(),
    order: v.number(),
    enabled: v.boolean(),
  })
    .index("by_userId", ["userId"])
    .index("by_groupId", ["groupId"]),
  merchants: defineTable({
    ...owner,
    name: v.string(),
    normalizedName: v.string(),
    color: v.string(),
    logoUrl: v.optional(v.string()),
    logoStorageId: v.optional(v.id("_storage")),
    transactionCount: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_and_normalizedName", ["userId", "normalizedName"]),
  // Statement names a merchant used to have. A rename or merge records the old
  // normalized name here so the next bank sync or import that still sends it
  // lands on the renamed merchant instead of recreating the old one. A real
  // merchant with the same normalized name always wins over an alias.
  merchantAliases: defineTable({
    ...owner,
    normalizedName: v.string(),
    merchantId: v.id("merchants"),
  })
    .index("by_userId_and_normalizedName", ["userId", "normalizedName"])
    .index("by_merchantId", ["merchantId"]),
  tags: defineTable({
    ...owner,
    verificationCursor: v.optional(v.string()),
    name: v.string(),
    color: v.string(),
    order: v.number(),
  }).index("by_userId", ["userId"]),
  transactions: defineTable({
    ...owner,
    ...transactionFields,
    source: v.union(
      v.literal("manual"),
      v.literal("plaid"),
      v.literal("simplefin"),
      v.literal("lunchflow"),
      v.literal("sample"),
      v.literal("csv"),
    ),
    searchText: v.string(),
    updatedAt: v.number(),
    // Writes that can introduce a category or tag move to the end of
    // cleanup scans, even for backdated imports and edits to old rows.
    referenceCommit: v.optional(v.commitTs()),
    editedFields: v.array(v.string()),
    plaidTransactionId: v.optional(v.string()),
    simplefinTransactionId: v.optional(v.string()),
    pendingTransactionId: v.optional(v.string()),
    removedFromBank: v.optional(v.boolean()),
    splitDraft: v.optional(v.array(split)),
    attachmentCount: v.optional(v.number()),
    importJobId: v.optional(v.id("importJobs")),
    importKey: v.optional(v.string()),
    // A category label is not a merchant identity; do not guess a bank match.
    importMatchDisabled: v.optional(v.boolean()),
    // The merged-away account this row came from or was combined with. A merge
    // never matches two of its own source rows to one kept row.
    mergeSourceId: v.optional(v.id("accounts")),
  })
    .index("by_userId_and_date", ["userId", "date"])
    .index("by_userId_and_referenceCommit", ["userId", "referenceCommit"])
    .index("by_userId_and_plaidTransactionId", ["userId", "plaidTransactionId"])
    .index("by_accountId_and_simplefinTransactionId", [
      "accountId",
      "simplefinTransactionId",
    ])
    .index("by_userId_and_importJobId", ["userId", "importJobId"])
    .index("by_userId_and_importKey", ["userId", "importKey"])
    .index("by_userId_and_source_and_accountId_and_date", [
      "userId",
      "source",
      "accountId",
      "date",
    ])
    .index("by_userId_and_merchantId_and_date", [
      "userId",
      "merchantId",
      "date",
    ])
    .index("by_userId_and_accountId_and_date", ["userId", "accountId", "date"])
    .searchIndex("search_text", {
      searchField: "searchText",
      filterFields: ["userId"],
    }),
  attachments: defineTable({
    privateDownload: v.optional(v.boolean()),
    ...owner,
    transactionId: v.id("transactions"),
    storageId: v.id("_storage"),
    name: v.string(),
    contentType: v.string(),
    size: v.number(),
  })
    .index("by_transactionId", ["transactionId"])
    .index("by_userId", ["userId"])
    .index("by_storageId", ["storageId"]),
  uploads: defineTable({
    ...owner,
    storageId: v.id("_storage"),
    purpose: v.union(v.literal("receipt"), v.literal("merchant")),
  })
    .index("by_storageId", ["storageId"])
    .index("by_userId", ["userId"]),
  // A spreadsheet import that runs on the server after the rows are uploaded,
  // so the person can leave the page (or close the tab) while it saves.
  importJobs: defineTable({
    ...owner,
    kind: v.union(v.literal("transactions"), v.literal("balances")),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("done"),
      v.literal("failed"),
    ),
    storageId: v.optional(v.id("_storage")),
    total: v.number(),
    processed: v.number(),
    inserted: v.number(),
    matched: v.number(),
    skipped: v.number(),
    updates: v.number(),
    accounts: v.number(),
    error: v.optional(v.string()),
    undoState: v.optional(
      v.union(v.literal("available"), v.literal("running"), v.literal("done")),
    ),
    undone: v.optional(v.number()),
    acknowledged: v.boolean(),
    startedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_updatedAt", ["updatedAt"]),
  activity: defineTable({
    ...owner,
    transactionId: v.id("transactions"),
    message: v.string(),
    // The AI connection that made this change, e.g. "ChatGPT".
    actor: v.optional(v.string()),
    grantId: v.optional(v.id("agentGrants")),
  })
    .index("by_transactionId", ["transactionId"])
    .index("by_userId", ["userId"]),
  rules: defineTable({ ...owner, ...ruleFields }).index("by_userId_and_order", [
    "userId",
    "order",
  ]),
  recurring: defineTable({
    ...owner,
    ...recurringFields,
  }).index("by_userId", ["userId"]),
  recurringPayments: defineTable({
    ...owner,
    recurringId: v.id("recurring"),
    date: v.string(),
    paid: v.boolean(),
  })
    .index("by_userId_and_date", ["userId", "date"])
    .index("by_recurringId_and_date", ["recurringId", "date"]),
  savedReports: defineTable({
    ...owner,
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
  }).index("by_userId", ["userId"]),
  investmentSecurities: defineTable({
    ...owner,
    simplefinConnectionId: v.optional(v.id("simplefinConnections")),
    itemId: v.optional(v.id("plaidItems")),
    ...securityFields,
  })
    .index("by_userId", ["userId"])
    .index("by_itemId", ["itemId"]),
  investmentHoldings: defineTable({
    ...owner,
    simplefinConnectionId: v.optional(v.id("simplefinConnections")),
    itemId: v.optional(v.id("plaidItems")),
    accountId: v.id("accounts"),
    securityId: v.id("investmentSecurities"),
    ...positionFields,
    syncedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_and_accountId", ["userId", "accountId"])
    .index("by_itemId", ["itemId"]),
  investmentTransactions: defineTable({
    ...owner,
    itemId: v.optional(v.id("plaidItems")),
    accountId: v.id("accounts"),
    securityId: v.union(v.id("investmentSecurities"), v.null()),
    ...investmentEventFields,
    canceled: v.boolean(),
    removed: v.boolean(),
  })
    .index("by_userId", ["userId"])
    .index("by_itemId", ["itemId"])
    .index("by_userId_and_date", ["userId", "date"])
    .index("by_userId_and_accountId_and_date", ["userId", "accountId", "date"]),
  investmentSyncStates: defineTable({
    ...owner,
    itemId: v.id("plaidItems"),
    syncedAt: v.union(v.number(), v.null()),
    historyFrom: v.union(v.string(), v.null()),
    historyTo: v.union(v.string(), v.null()),
    error: v.union(v.string(), v.null()),
  })
    .index("by_userId", ["userId"])
    .index("by_itemId", ["itemId"]),
  plaidItems: defineTable({
    ...owner,
    plaidItemId: v.string(),
    accessToken: v.string(),
    institutionId: v.string(),
    institution: v.string(),
    logoUrl: v.optional(v.string()),
    cursor: v.optional(v.string()),
    importFromDate: v.optional(v.string()),
    // Plaid accounts this Item must not import. Server-only: holds Plaid IDs.
    excludedAccounts: v.optional(
      v.array(
        v.object({
          plaidAccountId: v.string(),
          accountId: v.optional(v.id("accounts")),
          reason: v.union(v.literal("detached"), v.literal("merged")),
          at: v.number(),
        }),
      ),
    ),
    environment: v.union(v.literal("sandbox"), v.literal("production")),
    status: v.union(
      v.literal("connected"),
      v.literal("syncing"),
      v.literal("error"),
      v.literal("disconnected"),
    ),
    products: v.array(v.string()),
    pendingReconnect: v.optional(v.boolean()),
    error: v.optional(v.string()),
    attention: v.optional(connectionAttention),
    syncedAt: v.optional(v.number()),
    syncLease: v.optional(v.number()),
    syncVersion: v.optional(v.number()),
  })
    .index("by_userId", ["userId"])
    .index("by_plaidItemId", ["plaidItemId"])
    .index("by_userId_and_institutionId", ["userId", "institutionId"]),
});
