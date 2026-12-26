# Plaid connections

Marten uses Plaid directly from Convex actions. Browser clients receive short-lived Link tokens and safe connection metadata; access tokens and Plaid secrets stay on the server.

## Getting credentials and understanding the Trial

Plaid's free Trial allows **10 Production Items, created in total, for the life of the Plaid team**. An Item is one login at one institution and can hold several accounts (a Chase login with three cards and two bank accounts is one Item). Creating an Item spends a slot permanently: disconnecting or removing it in Marten or in Plaid's dashboard does not return the slot. Reconnecting an existing Item in update mode (Marten's **Reconnect**) does not spend a new one, so repair a broken connection rather than adding the institution again. The Trial includes Transactions, Liabilities, and Investments, which are the products Marten uses. Sandbox is separate: free, fictional institutions and data, no effect on the Trial count, and the only environment automated tests may use.

To obtain credentials, sign up at [dashboard.plaid.com](https://dashboard.plaid.com), start with the Sandbox keys, and apply for Production access (the Trial is the plan you are approved into). Then set `PLAID_CLIENT_ID`, `PLAID_SECRET`, and `PLAID_ENV` on the Convex deployment as described below, and register the site's HTTPS origin as an allowed redirect URI for OAuth institutions such as Chase. Eligibility, approval, OAuth institution availability, and any pricing after the Trial are decided by Plaid. The [README](../README.md#how-plaids-free-trial-works) walks through this for newcomers; [bank provider options](bank-provider-options.md#how-plaids-limit-works) records the sources and the shared-deployment implications.

## Configuration

Set these environment variables on the intended Convex deployment:

- `PLAID_CLIENT_ID` and `PLAID_SECRET`: the matching Plaid credentials.
- `PLAID_ENV`: explicitly `sandbox` or `production`. Missing or invalid configuration disables new links; there is no implicit sandbox fallback.
- `PLAID_REDIRECT_URI`: the OAuth callback URL registered in Plaid's dashboard, when OAuth is enabled. The authenticated Shell mounts `PlaidLinkFlow`, which preserves a short-lived Link token and flow context in session storage and resumes Link when `oauth_state_id` is present. The session is bound to the signed-in user and cleared on completion, cancellation, or expiration. Both new connections and reconnects use this flow.
- `SITE_URL`: the app's public origin, also used by authentication.
- `PLAID_ALLOWED_EMAILS` (optional): a comma-separated, case-insensitive list of verified sign-in emails allowed to link Plaid. Signup alone does not prove ownership. An allowed user verifies their sign-in mailbox once with the eight-digit email code in **Add account** (or a completed password reset) to establish Convex Auth mailbox verification; merely requesting a code does not count, and Plaid verification does not enable reminder emails. When it is set, `plaid.status` reports `restricted: true` and `configured: false` for anyone else, the Add account dialog offers SimpleFIN and Lunch Flow as user-owned bank connections, and new Link tokens and token exchanges are refused server-side. Existing connections keep syncing regardless of the list. Leave it unset for a self-hosted deployment where every user may use Plaid.

`CONVEX_SITE_URL` is supplied by Convex. Link requests register `${CONVEX_SITE_URL}/plaid/webhook`. This endpoint validates Plaid's ES256 JWT, key state, issued-at time (at most five minutes old), and SHA-256 of the original request body before scheduling internal work.

Production credentials, Trial access, OAuth allowlists, and an actual institution connection are separate requirements. A successful development push does not prove a real bank connection works. Do not put credentials in client environment variables, source, screenshots, or logs.

## Link and accounts

The connection chooser uses server-reported eligibility. Eligible household emails see Plaid before the subscription providers; an unverified eligible email sees an email-verification step. Verification is bound to the current sign-in email and does not subscribe the person to reminders. Public FAQ copy does not advertise the private exception.

Transaction connections offer available history, from today, or a custom start date. The optional `plaidItems.importFromDate` persists through OAuth and every sync. It filters only new rows; existing provider rows still receive corrections. Reconnect/update mode does not change that cutoff. See [importing](importing.md#spreadsheet-history-and-bank-connections) for category-only spreadsheets and reversible overlap review.

The checking/cards choice initializes Transactions, collecting additional consent for Liabilities and Investments. The investments choice initializes Investments and collects additional consent for Transactions and Liabilities. Marten calls cached investment holdings and paginated investment activity endpoints for consented investment accounts; see [Investments](investments.md). Investment and IRA totals use the institution's cached current account balance, not available cash. Holdings are never added to net worth a second time.

Anonymous public-demo users cannot create or update Link, exchange a public token, store a live Item, or start/commit a bank sync, even if a profile incorrectly claims to be personal. The check uses the authenticated user's server-side `isAnonymous` flag before provider access. Registered sample-workspace users still need to clear sample data before connecting. Existing owned-Item disconnection remains available to revoke access; it cannot create bank access.

`/accounts/get` supplies cached balances. Marten does not call paid on-demand `/accounts/balance/get`, `/transactions/refresh`, or `/investments/refresh` endpoints. Credit/loan items with consent are queried for liabilities to obtain statement balances, minimum payments, and due dates when supported. Product access and billing remain governed by the Plaid account; this integration does not upgrade a plan.

Use update mode for an existing institution. Chase and Charles Schwab can invalidate an earlier OAuth connection when the same credentials create another Item. The server checks the authoritative Item and institution returned by Plaid, rejects duplicate active institutions for a user, and asks the user to repair the original connection with Reconnect. Client-provided institution names or IDs are never authoritative.

Marten currently accepts USD account and transaction values only. Unsupported currencies and unavailable current balances produce a visible connection error without inventing a conversion or treating brokerage cash as total assets. Bank account names and visibility choices are retained during sync.

## Transaction synchronization

- Fetch `/transactions/sync` until `has_more` is false. On `TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION`, discard the entire fetched loop and restart at the last committed cursor (up to three attempts).
- Normalize and apply changes in bounded idempotent batches. A version and expiring lease fence every write. A superseded or disconnected sync cannot commit.
- Apply additions and modifications before removals. The posted transaction takes over its pending row ID, preserving attachments, activity, notes, tags, merchant/category choices, and other annotations.
- Advance the stored cursor only after every batch succeeds. An interrupted import replays from the original cursor; earlier applied batches are safe to repeat.
- Preserve removed records with `removedFromBank` while excluding them from active financial queries and merchant counts.
- If a bank changes a split transaction's total, retain the original allocation in `splitDraft`, clear the active split, and mark the transaction for review. Reports use the bank's posted total until the user reconciles the draft.
- Prefer Plaid's category intent to amount sign: merchant refunds reduce expense categories; income and transfers are handled separately. Ordered rules apply when importing new transactions.

A six-hour cron scans connections in pages of 25 and schedules catch-up syncs. Verified webhooks normally update them sooner. New Transactions Link requests ask for 730 days of history. Sync also sends `options.days_requested: 730` so Transactions can request that history when first initialized after an investments-first Link. Update-mode Link retains its existing account/consent flow without new-link product initialization parameters. The history actually available depends on Plaid and the institution; these requests do not establish a two-year backfill for an existing connection. One sync loop is bounded to 100 Plaid pages; one connection supports up to 100 shared accounts.

Before inserting a new transaction, ingestion looks for an unlinked spreadsheet row on the same account with the same amount within three days and adopts it: the row gains the Plaid transaction ID, the bank's date and statement text, and `source: "plaid"`, while its merchant, category, notes, tags, receipts, and review state stay. This is how history imported from another app (such as Monarch Money) merges with a later connection. See [importing](importing.md).

Disconnect first stops sync while retaining transaction history, account settings, and cached balances in net worth, then revokes the Item with Plaid. Disconnecting does not mark a bank account closed. Access tokens are cleared after successful revocation. If revocation fails, the connection displays a retryable error and the Disconnect action remains available.

Sample workspaces cannot create Link tokens or exchange live bank connections. The user must explicitly clear sample data and use a personal workspace first.

## Verification

Focused tests cover pending-to-posted identity, annotations and receipts, split drafts, idempotency, removals, merchant counts, account preferences, lease fencing, ownership, demo separation, metadata redaction, and webhook signatures. The development endpoint rejects unsigned webhooks with HTTP 401 and unauthenticated status reads with a sign-in error. A real institution Link/consent flow and subsequent cached-data sync still require an authorized account holder.

On 2026-09-10, the coordinating browser review completed embedded Plaid Sandbox Link for First Platypus Bank and observed 14 imported accounts. Refresh displayed credit liability fields, including a $1,708.77 statement balance, $20 minimum payment, and payment dates. After renaming the credit card to “QA Visa,” completing Reconnect retained the same 14 accounts and the edited name. Disconnect displayed a disconnected institution while preserving the $410.00 card balance and cached net worth of −$77,164.00.

These are fictional Sandbox values. The Chase OAuth popup could not be completed in the in-app browser, so the Sandbox result does not verify OAuth return in a browser, real institution coverage, live credentials, or production operation. OAuth session-boundary behavior is covered separately by unit tests.

Official references: [Link product initialization](https://plaid.com/docs/link/initializing-products/), [duplicate Items](https://plaid.com/docs/link/duplicate-items/), [Transactions pagination](https://plaid.com/docs/errors/transactions/), [cached account balances](https://plaid.com/docs/api/accounts/), [Liabilities](https://plaid.com/docs/api/products/liabilities/), [webhook verification](https://plaid.com/docs/api/webhooks/webhook-verification/), [personal finance categories](https://plaid.com/docs/transactions/pfc-migration/).

### Account reconciliation, reconnect, and duplicate recovery

`plaidItems.attention` classifies connection errors as `"reconnect"` (expired login, broken MFA, revoked consent), `"wait"` (temporary institution outage), or `"admin"` (configuration issue), surfacing actionable **Reconnect** banners on Accounts, Account detail, and Dashboard in addition to Settings → Institutions. After Link update mode succeeds, Marten checks ownership and records the repair (`prepareReconnectSync`) before requesting an immediate refresh. If the manual sync limit delays the refresh, the repair still stands.

Plaid sends [`PENDING_EXPIRATION` and `PENDING_DISCONNECT`](https://plaid.com/docs/api/items/#pending_disconnect) before access ends. Marten sets the optional `plaidItems.pendingReconnect` flag so **Sync now** and the six-hour catch-up can keep importing balances and transactions without dismissing **Reconnect**. A successful retry clears a temporary or unrecognized error and keeps the advance notice. Link update mode, re-exchanging the same Item, `LOGIN_REPAIRED`, or disconnecting the bank clears the notice.

`isAccessEndedError` identifies the failures that replace an advance notice with an access error and restore the last successful sync date in the banner. These are `ITEM_LOGIN_REQUIRED`, `INVALID_ACCESS_TOKEN`, `ITEM_NOT_FOUND`, `USER_PERMISSION_REVOKED`, and `ITEM_LOCKED`. The fallback `"reconnect"` action alone does not establish that access ended.

Account refresh runs bidirectional 1-to-1 reconciliation (`reconcilePlaidAccount`) before inserting a new account:

1. **Same-Item rotated `account_id`** (common after Chase, Amex, or Schwab OAuth reconnects): matches an orphaned account on the same Item by `(mask, kind, currency)` or exact normalized name, updates `plaidAccountId`, appends the old ID to `previousPlaidAccountIds`, and sets `reconciledAt`.
2. **Disconnect and re-add**: matches an open disconnected/unconnected account from the same institution by `(mask, kind, currency)` + compatible name.
3. **Imported manual history**: adopts an open unconnected imported manual account matching source label, last four digits, type, and currency.

When `reconciledAt` is set on an account, transaction ingestion matches replayed posted transactions against prior posted rows (`findBankDuplicateTransaction`: exact amount, 3-day window, matching normalized description/merchant, rejecting ambiguous ties) and folds stray pending twins before inserting new rows. Existing duplicates can be combined in Account detail → **Merge a duplicate account**.

Each refresh reserves accounts still known by their current Plaid ID before trying former IDs, so the order Plaid lists accounts in never matters. A former ID returned beside the account that replaced it is skipped. `presentInLastSync` records whether the latest refresh returned an account, and Account detail shows **Not in last bank sync** when it did not.

### Stopping, resuming, and merging one account

**Stop syncing this account** (`workspace.detachAccount`) turns one account into a manual account while its siblings keep syncing. The Item records the Plaid ID in `excludedAccounts`, and that same mutation bumps `syncVersion`, so running work is discarded. Accounts, transactions and investments for excluded IDs are skipped; pagination and the cursor still advance. The list holds at most 100 entries and refuses more rather than dropping one, survives Reconnect, and is never returned to a client. The last syncing account cannot be stopped: disconnect the bank instead. Bank access and Plaid billing are per Item and do not change.

**Resume syncing** (`plaid.resumeAccount`) removes the exclusion and replays the Item from an empty cursor within its import cutoff. Saved rows match by Plaid transaction ID. Plaid does not repeat removals from before the replay, so an authorization the bank cancelled while the account was stopped stays until it is hidden.

A stopped account is never matched automatically. Connecting the same bank again as a new Item creates a separate account, which can then be merged.

Two copies on one Item can be merged directly. The first `mergeAccounts` batch stops the removed copy and saves the merge rules in `mergeState`; an interrupted merge can only be finished into the same account. Moved rows drop their bank IDs, so the retired feed can never change them. Unreviewed pending rows without notes, tags, splits, edits or receipts are dropped when the kept account is connected.

## Choosing a service

The account dialog presents the service first. Configured, eligible Plaid users choose checking/cards or investments only after selecting Plaid; those modes request different Plaid products. SimpleFIN and [Lunch Flow](lunchflow.md) review account types after reading their own connected accounts. Institutions displays one overall empty state and existing provider connections, without claiming Plaid is unavailable merely because it has no items.

Provider secrets: new Plaid access tokens are sealed with AES-256-GCM and require a valid `CREDENTIALS_KEY`. Requests decrypt only on the server. Existing tokens can be sealed in place through the bounded [security migration](security-hardening.md); do not rotate or discard the sealing key. Link creation, exchanges and manual syncs have per-user budgets. Webhook bodies are capped while streaming, verification-key lookups are briefly cached, and public requests have address/global abuse budgets before a Plaid key request.
