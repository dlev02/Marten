# Verification record

## December 26 — Transaction references during cleanup

- I ran `npm test` (486 tests across 62 files), `npm run lint`, `npm run build` and `npx tsc -p convex/tsconfig.json --noEmit`. All passed.
- In `convex-test` I inserted a backdated split draft during a large category merge through the agent tool. I verified that the source survived the first scan and the draft moved before deletion. During tag deletion I inserted a backdated transaction, checked that the rule stopped applying the tag, then retagged an earlier row during verification. Both rows kept their other tag.
- I reproduced a failed retry with an obsolete verification cursor. After the fix, a null cursor restarted tag cleanup across 101 transactions and an empty string resumed at the last page.
- Removing investment trades preserved a zero-count merchant referenced by a withdrawn bank transaction and deleted the unreferenced merchant. I used fictional records and did not deploy the index, exercise the browser or connect to a live bank.
- After merging `main` at `85885d1`, I reran all four checks. All 499 tests across 62 files passed, along with lint, the build and the Convex typecheck.

## December 26 — Plaid reconnect notices

- I reproduced both advance notices disappearing after a successful catch-up sync. With fictional Plaid responses, I verified that scheduled and manual syncs kept the notice visible while updating the balance, transaction, cursor, and sync time. Link update completion, same-Item exchange, and `LOGIN_REPAIRED` cleared it. An ordinary outage cleared on retry.
- I checked Accounts in Chromium at laptop, tablet, and phone widths in both themes using local Vite with fictional query and action results. I checked the notice in Institutions during **Sync now**, opened the account detail, and exercised Reconnect with a simulated repair. I did not test Safari, live Link, or a real bank.
- I used the full 10-request manual sync allowance, completed a simulated Link repair, and confirmed the refresh was rate-limited while the notice cleared and stayed cleared through the next six-hour sweep. Another user could not clear it.
- I reproduced and fixed an accompanying error code overriding a pending webhook, a stale Connected badge after detaching an account with an expired sync lease, and conflicting messages after a login failure. I checked the dated banner and the single access error in Chromium at 1366, 820, and 390 pixels with fictional data.
- I reproduced a pending notice being erased by an `INTERNAL_SERVER_ERROR` sync failure and an `UNKNOWN` error webhook. I verified the notice survived both failures and the next successful sync. In Chromium with fictional data, I checked that **Sync now** cleared the temporary error and left **Reconnect** visible.
- `npm test` passed all 496 tests in 62 files. `npm run lint`, `npm run build`, and `npx tsc -p convex/tsconfig.json --noEmit` passed.

## December 26 — Transaction amount filters

- I ran `npm test` (480 tests across 62 files), `npm run lint`, and `npm run build`. All passed.
- I used agent-browser in Chromium with local Vite preview and the development Convex backend (`stoic-narwhal-224`). In /demo → Transactions with Summary open, rapid Min amount entry of `1000` sent one `transactions:list` and one `transactions:summary` subscription for 100000 cents over the WebSocket. No subscriptions appeared for `1`, `10`, or `100`. The input showed all four digits while the prior summary remained visible, followed by one loading transition and 12 matches.
- I also checked Max amount `1050` on desktop and distinct minimums `1001` and `1002` on phone to avoid cache reuse. Each produced one list and one summary subscription and one loading transition. Across light and dark at 1440×900 and 390×844, Clear filters restored the cached 250-transaction summary in 16–34 ms. Clear search and filters restored it in 30 ms from an empty search result. I saw no page or console errors or horizontal overflow. I did not test Safari or measure backend row reads.

## December 26 — Skip unneeded merchant lookups and widen rule preview pages

- **Transaction metrics (`convex-test`, `ctx.meta.getTransactionMetrics()`)**:
  - Non-merchant rule (`statement contains`, 4 matches across 200 transactions / 50 distinct merchants): `previewRule` dropped from 2 calls / 300 docs / 107,996 bytes to 1 call / 200 docs / 89,336 bytes (0 merchant reads); `applyRule` dropped from 2 calls / 308 docs / 110,746 bytes to 2 calls / 212 docs / 92,826 bytes (0 merchant reads for the 196 non-matching rows). Across 500 transactions / 50 merchants, `previewRule` dropped from 5 calls / 750 docs / 270,326 bytes to 1 call / 500 docs / 223,676 bytes (5× fewer calls).
  - Combined `match: "all"` rule (`statement contains` + `merchant equals`, 1 match across 200 transactions / 50 distinct merchants): `previewRule` dropped from 2 calls / 300 docs / 107,996 bytes to 1 call / 204 docs / 90,076 bytes (only the 4 rows passing the statement check read their merchant); `applyRule` dropped from 2 calls / 305 docs / 109,502 bytes to 2 calls / 209 docs / 91,582 bytes.
  - Merchant-only rule across 500 transactions with 500 distinct merchants: `previewRule` dropped from 5 calls (21 ms) to 1 call (10 ms) at 1,000 docs / 318,446 bytes, staying well within Convex's 1 s query limit.
- **Browser QA (Chromium `agent-browser` against local `vite preview` + dev backend `stoic-narwhal-224`)**:
  - Deployed `convex/settings.ts` to `stoic-narwhal-224` (`npx convex dev --once`, 3.16 s) and verified `/demo` → Settings → Rules at `1440×900` and `390×844` in both light and dark themes.
  - Exercised creating a rule, previewing both merchant-name and original-statement conditions over the live development Convex WebSocket (`11 matching transactions` returned for `"coffee"` using 500-row pages), saving the rule, and reopening it to preview again with zero console or page errors and no horizontal overflow at `390×844`.
- **Automated checks**: `npm test` (62 files, 475 tests, including the new regression in `convex/transactionRefinements.test.ts` covering non-merchant short-circuiting, merchant-only `match: "all"`, mixed `match: "all"`/`"any"`, and 500-row preview / 100-row apply bounds), `npm run lint` (`tsc -b --force` + ESLint `--max-warnings 0`), and `npm run build` all passed.
- **Remaining limits**: Real Safari (macOS/iOS) and production deployment were not separately exercised in this pass.

## December 26 — Dashboard spending without Cash Flow

- I measured `transactions.reportSummary` with `ctx.meta.getTransactionMetrics()` in `convex-test` using 50 fictional purchases per month from April through September. Dropping the timeline reduced reads from 303 documents / 131,935 bytes to 53 documents / 22,435 bytes. Both queries returned 50 September purchases, $2,100 in spending and identical category breakdowns.
- I checked `/demo` in Chromium with `agent-browser` against local Vite preview at 1440×900, 820×1180 and 390×844 in light and dark themes. The demo used fictional data over a live development Convex WebSocket. I observed the six-month arguments with category grouping and only `from` and `to` after hiding Cash Flow in Customize. I checked December's empty spending panel and set the browser clock to September for populated data. Spending stayed at $3,851 through hiding and restoring Cash Flow, with no console or page errors.
- `npm test` (474 tests across 62 files), `npm run lint` and `npm run build` passed.

## December 26 — Reminder delivery early exit and mutation-first email sweep

- **Automated checks**: `npm test` (62 files, 474 tests, including 18 tests in `convex/reminders.test.ts`), `npm run lint` (`tsc -b --force` + ESLint `--max-warnings 0`), and `npm run build` all passed after merging `origin/main` (combining with merchant-scoped `automaticPaymentsForUser`).
- **Transaction metrics & scheduling (`convex-test`, 500 transactions in window)**:
  - Repeat `claimEmail` after reminders were already claimed dropped from 507 docs / 217,637 B to 7 docs / 1,857 B; repeat `claimBrowser` dropped from 507 docs / 217,641 B to 7 docs / 1,861 B.
  - Verified `sweep` schedules `reminders:dispatchEmail` mutations instead of `reminderDelivery:sendDue` actions, `dispatchEmail` schedules zero actions when nothing is due or already claimed, scheduled `reminderDelivery:deliverBatch` arguments contain no email address, opt-out or missing Brevo config cancels claimed rows without sending, and unclaimed recurring bills still evaluate automatic and manual paid status with exact per-merchant deduplication.
- **Remaining limits**: Email sending was verified against a mocked Brevo endpoint in `convex-test`; live Brevo delivery was not exercised.

## December 26 — Smaller Marten mark and brand icon caching

- **Automated checks**: `npm test` (61 files, 457 tests), `npm run lint` (`tsc -b --force` + ESLint `--max-warnings 0`), and `npm run build` passed, with `dist/marten-mark.png` at 13,972 bytes (down from 643,662 bytes, 420×420 with full 256-level alpha and uniform `#346484`).
- **Local visual QA (Chromium `agent-browser` against local `vite preview`)**: Inspected the resized `public/marten-mark.png` beside the original on light and dark backgrounds, then rendered `/` (header mark and 132×140 `.night-brand`), `/support` (96×100 `.support-mark`), and `/demo` (sidebar and mobile header mark) at `1440×900` (2×) and `390×844` (2×) in both light and dark themes with zero console errors.
- **Deployed Netlify header check (`deploy-preview-12--marten-money.netlify.app`)**: Verified via `curl -sI` that `/brands/chase.svg` and `/brands/catalog/airbnb.svg` both return `cache-control: public,max-age=86400` while retaining all `/*` security headers (`content-security-policy`, `strict-transport-security`, `x-frame-options: DENY`, `x-content-type-options: nosniff`, `referrer-policy`, `permissions-policy`), and `/marten-mark.png` returns `HTTP/2 200`, `content-type: image/png`, and `content-length: 13972`.
- **Remaining limits**: Real Safari (macOS/iOS) and native browser notification icon rendering were not separately exercised beyond headless Chromium.

## December 26 — Browser reminder checks

- All 449 tests, lint and production build passed. With simulated tabs opened
  at minutes 0 and 4, closing the first after its minute-5 check and focusing
  the second at minute 9 left one timer that fired at minute 10.
- A temporary simulated-clock
  check with three dispatcher instances sharing storage recorded 96 claims in
  eight hours, skipped a repeat focus, retried on reconnect and stopped after
  cleanup. Native notification delivery and Safari were not exercised.

## December 26 — Skip unused subscriptions

I checked fictional demo data in Chromium at desktop, tablet and phone widths across both themes. On fresh loads I inspected outgoing Convex query names. Dashboard requested all three queries with the four related widgets visible and none with them hidden. Restoring the widgets loaded their panels. With an investment account, Preferences requested the count only with activity off. The global browser status query ran with native modelContext and disappeared with it masked. I did not measure billed reads or exercise a workspace without investments. The cache can retain earlier subscriptions for ten minutes. All 446 tests, lint and build passed.

## December 25 — Stop, resume, and merge single accounts

- **Live dev backend (`stoic-narwhal-224`)**: Deployed the additive schema and functions via `npx convex dev --once`.
- **Browser QA (Chromium against local Vite, fictional demo workspace)**: With four copies of two accounts on one Plaid Item and two accounts on one SimpleFIN connection, checked the missing-from-sync status, Keep default, Swap and its warning, a completed two-batch merge (50 transactions afterwards: 44 moved plus 6 combined), stopping accounts on both services, the resume dialog, the last-account message, finishing an interrupted merge, and in-app links from Institutions. Checked desktop light at 1440×900, tablet light and dark at 820×1180 (Account detail, Merge modal, Swap Keep/Remove, Institutions), and phone dark at 390×844, with zero console or page errors. The temporary seed fixture was removed afterwards.
- **Real iOS Safari QA (`iPhone 18 Pro` Simulator, iOS 27.2)**: Exercised `/demo` → Accounts → Everyday Checking → Merge duplicate accounts → Picker selection → **Swap** Keep/Remove in dark appearance; confirmed crisp Lucide SVG icons, sticky header/footer scrolling, and non-wrapping signed net-worth impact (`−$42,300.00`).
- **Automated checks**: `git diff --check`, `npm run lint` (`tsc -b --force` + ESLint `--max-warnings 0`), `npx tsc -p convex/tsconfig.json --noEmit`, 446 tests across 59 files, and `npm run build` passed. `convex/accountSync.test.ts` drives complete syncs against fictional Plaid, SimpleFIN and Lunch Flow responses. Removing each of six safeguards in turn made it fail.
- **Remaining proof boundaries**: No real bank was used. Resuming against live Plaid and the bridge review dialog after **Resume syncing** (unavailable in the demo) were not exercised against live credentials.

## December 24 — Bank reconnect deduplication, merchant cleanup, inline creation, cash purchases, sticky modals, and customizable mobile navigation

- **Live dev backend (`stoic-narwhal-224`)**: Deployed additive schema (`profiles.navigation`, `plaidItems.attention`, `simplefinConnections.attention`, `accounts.previousPlaidAccountIds`, `accounts.reconciledAt`) and functions (`bridgeConnectionsSlice`, `previewAccountMerge`, upgraded `mergeAccounts`, `transactions.createCash`, `plaidInternal.prepareReconnectSync`, `simplefinInternal.previewContext`) via `npx convex dev --once` (3.64s).
- **Browser QA (Chromium `agent-browser` against local Vite + `stoic-narwhal-224` on `/demo`)**:
  - Verified `/transactions?new=cash` opened Add Transaction with **Cash** pre-selected and stripped `new` from the URL so reloads do not reopen the dialog; verified Escape triggered **Discard changes?** while **Keep editing** preserved the draft amount (`18.50`).
  - Created `"Farmers Market"` and tested `"Local Coffee"` (auto-suggesting the illustrated coffee cup icon via word-level fallback) inline from `CategoryPicker`'s pinned `+ Create category` footer inside a dirty Add Transaction modal without triggering the outer unsaved-changes guard; saved a `$18.50` cash transaction for `"Joe's Farmstand"` and verified reload persistence, `"Spending only"` Cash row on Accounts (net worth unchanged at `$284,620`), and Cash Flow inclusion (`$18.50`).
  - Verified **Add account → Add manually** `"Track cash spending"` preset card, Account detail **Merge a duplicate account** modal with Keep/Remove cards and live `previewAccountMerge` summary (`41 transactions move. 0 duplicates are combined. Net worth changes by −$12,480.00`), and non-wrapping signed amounts.
  - Verified **Settings → Preferences → Navigation**: rapid back-to-back hides and reorders persisted across reload without dropping clicks, updated `"Phone tab"` badges and desktop sidebar order immediately, and **Reset to default** restored all 9 pages.
  - Verified responsive layouts in both Light and Dark themes across `1440×900`, `820×1180` (iPad portrait keeps sidebar), `390×844` (fixed bottom tab bar + **More** bottom sheet + no hamburger drawer), `390×620` (scrolled `Add transaction` keeps sticky header & Save footer visible), `320×667` (narrow phone tab bar), and the public homepage `/` with `viewport-fit=cover`. Caught and fixed sticky modal header negative-margin overlap (`03`/`05`), `?new=cash` URL persistence (`06`), rapid-click blocking in Navigation preferences (`13`), and line-break after minus sign in merge preview (`30`). Zero console or page errors.
- **Real iOS 27.2 Simulator Safari (`iPhone 18 Pro`)**:
  - Verified `/demo` Dashboard, fixed bottom tab bar (`Dashboard`, `Accounts`, `Transactions`, `Cash Flow`, `More`) clearing Safari's bottom bar with safe-area insets, **More** bottom sheet opening and closing cleanly, and **Transactions → Add transaction** rendering with sticky header/footer, no unintended keyboard auto-popup on coarse pointer, and crisp SVG/Lucide icons with no emoji substitution.
- **Automated checks**: `npm run lint` (`tsc -b --force` + ESLint `--max-warnings 0`), `npx tsc -p convex/tsconfig.json --noEmit`, `npm test` (58 files, 439 tests — covering merchant brand preservation for `Spotify`/`Spectrum`/`Square`/`Postmates`/`Forever 2024`, Plaid rotated-ID & disconnect/re-add reconciliation without duplicate transactions, SimpleFIN reconnect preview mapping & pre-lease error persistence, duplicate bank account merges preserving identical same-day purchases and preventing doubled holdings, `createCash`, and `profiles.navigation` validation), and `npm run build` all passed.
- **Remaining proof boundaries**: Real Plaid Production OAuth reconnect (e.g., Chase/Amex/Schwab) and live SimpleFIN/Lunch Flow credential expiry require an authorized bank account holder; already-corrupted merchant rows saved before this fix remain in existing workspaces until renamed or merged in Settings → Merchants, and pre-existing duplicate Plaid accounts require one-time user review in Accounts → Merge a duplicate account (after disconnecting any stale duplicate link).

## December 23 — Spreadsheet review, undo and private samples

- **Live dev backend (`stoic-narwhal-224`) & authenticated browser QA (Chromium `agent-browser`)**:
  - Deployed additive schema (`transactions.importJobId`, `by_userId_and_importJobId`, `importJobs.undoState`/`undone`) and functions via `npx convex dev --once` (3.4s).
  - Signed up a fresh empty fictional QA workspace (deleted via self-service deletion afterward) and verified zero console errors across the full flow:
    - Visible `Import` button in Transactions header and `Import a spreadsheet` in empty state, native `Import a spreadsheet` provider choice in Add Account, `Import spreadsheet` + `Add connection` in Settings → Institutions, and Global Search matches for `"import data"`, `"google sheets"`, and `"redact"`.
    - Uploaded a multi-sheet `.xlsx` with a cover sheet first and a messy Chase-style tab (`Sept 2, 2021`, `09/03/2021 2:30 PM`, `9/5/21`, `-$14.50`, `86.27-`, `+$19.99`, dated subtotal with formula, no Account column): auto-selected `"Chase Sapphire"`, skipped 1 subtotal row, displayed the concrete sign-review banner, created `"Chase Sapphire"` (`Credit card`) inline, imported all 3 transactions live, and then ran **Undo this import** through the confirmation dialog (`3 imported transactions removed`, returning Transactions to the empty state).
    - Verified `/transactions?import=sample` in dark mode against the same `.xlsx`: rendered a 7,036-byte redacted JSON skeleton (`Sheet_01`/`Sheet_02`, `Merchant_01`, `SUM`, `A1:D1`) with zero leaks of source text, amounts, dates, custom formats, or formula literals.
- **Real iPadOS 27.2 Simulator Safari (`iPad Air 11-inch (M4)`)**:
  - Verified Transactions header `Import` button, `Import transactions` dialog with `Download template CSV` and `Export private layout sample` aligned cleanly in the guide footer, nested `Private layout sample` dialog opening and closing cleanly, dark-mode `Add an account` modal with `Import a spreadsheet`, and caught/fixed `Settings → Institutions` header buttons clipping off the right edge at 11" portrait width by wrapping `.institutions-heading`.
- **Automated checks**: `npm run lint` (`tsc -b --force` + ESLint `--max-warnings 0`), `npm test` (58 files, 433 tests including the `importEval.test.ts` messy-spreadsheet eval table, private sample redaction checks, and 205-row Convex batched undo/ownership/bank-adoption preservation test), and `npm run build` all passed.
- **Remaining proof boundaries**: Full 50,000-row upload, Safari file-picker/clipboard copy on a physical iPad, and undo with attached receipt files were not separately exercised beyond unit/Convex fixtures.

## December 23 — Auth timeout fix, Plaid OAuth/guards, performance & iPad touch pass

- **Live dev backend (`stoic-narwhal-224`)**: Deployed functions via `npx convex dev --once` (4.73s) and verified real Convex Cloud execution on a temporary fictional QA account (scheduled for self-service deletion afterward):
  - PBKDF2-SHA512 (`210,000` iterations via Web Crypto) sign-up completed end-to-end in `944ms` cold; valid sign-in verified in `325ms` first / `176ms` warm (replacing pure-JS Scrypt, which exceeded Convex's 1-second mutation limit in production on Dec 23).
  - Wrong-password sign-in returned the client-safe `ConvexError` (`"The email or password is incorrect."`) in `192ms` instead of a redacted server error.
  - `transactions.reportSummary` (6-month timeline + current month) completed in `169ms` in one query; `transactions.list` with `sort: "oldest"` and `review: "unreviewed"` returned ascending rows in `91ms`.
- **Browser QA (Chromium `agent-browser` against local Vite + `stoic-narwhal-224`)**:
  - `/sign-in` at `390×844` dark: `scrollWidth === innerWidth === 390` (no horizontal overflow); submitting invalid credentials rendered `"The email or password is incorrect."` inline inside `.auth-error` with inline `Forgot password?` aligned beside the Password label.
  - Dark profile menu hover: `.profile-menu` `rgb(42, 42, 38)` with hovered item `rgb(60, 60, 54)` (`--menu-hover`).
  - Settings → Merchants clicking `Edit`: panel rect stayed fixed at `{ left: 464, width: 933 }` (`deltaLeft: 0`, `deltaWidth: 0`), `body[data-scroll-locked]` computed `margin-right: 0px` and `padding-right: 0px`.
  - Cash Flow (Yearly 2026) and Reports (6M) rendered totals (`$51,944 / $26,618 / $25,326` and `$23,647 / $13,135 / $10,513`) from `reportSummary`; clicking `Rent` opened the drilldown drawer via `reportDrilldown` (6 rows, `$14,100.00`).
  - Transactions at `820×1180` (11" iPad portrait): `Amount` cell computed `position: sticky`, fully visible (`left: 677`, `right: 801`, `docOverflow: false`); switching to `Oldest first` returned `April 1, 2026` first with `Oldest 100 transactions · scroll for more`. Zero console or page errors.
- **Real iPadOS 27.2 Simulator Safari (`iPad Air 11-inch (M4)`)**:
  - Verified `/demo` Dashboard, Transactions, Reports, and `/sign-in` in real Safari (light appearance).
  - Confirmed sticky `Amount` column and always-visible category chevrons on 11" iPad portrait Transactions, tapping a category picker opened cleanly without raising the on-screen keyboard over the list, and tapping the `InfoTip` (`How this period is counted`) on Reports opened the `.info-popover` card cleanly by finger.
- **Automated checks**: `npm run lint` (`tsc -b --force` + ESLint `--max-warnings 0`), `npm test` (57 files, 425 tests including PBKDF2/legacy Scrypt auto-upgrade and server-side `reportSummary`/`reportDrilldown`/`list` filter & sort tests), and `npm run build` all passed.
- **Remaining proof boundaries**: Production Convex (`confident-kiwi-9`) and Netlify (`main`) have not been deployed yet pending approval; real Plaid bank OAuth / Schwab OAuth approval and Plaid Trial item counter remain to be confirmed by the account holder in `dashboard.plaid.com`; desktop macOS Safari with macOS "Show scroll bars: Always" was not separately exercised beyond Chromium and iPadOS Safari.

## December 21 — Convex dependency patches

- A clean install resolved a single `ws` at 8.23.1. Both router packages remained on 7.18.7. `npm audit --omit=dev` found zero vulnerabilities.
- Typecheck, lint, all 423 tests across 57 files and the production build passed locally. No backend deployment or live authentication check was performed.

## December 20 — Theme changes and settings alignment

- In the fictional demo, Safari at 800px showed a 6px rail jump while AI connections loaded. After matching the sticky inset to page padding, the rail and section title stayed at y=82 through Merchants, Rules, Preferences, AI connections and Help & FAQ. Chromium at 1440px held both at y=88.
- The intermittent skip-link flash was not reproduced before editing. Checked stable positions during theme changes, keyboard access to Skip to content, and the two profile chevron states. Reviewed Chromium layouts at 1440, 820 and 390px.
- With production preview CSP and app JS bundles blocked, Chromium painted the saved dark canvas (#191917) with an empty React root. Reloading with bundles enabled kept that color. Checked the dark homepage in iPhone and iPad Simulator Safari. The iPad header clipped its last action at 820px, so compact navigation now starts at 960px.
- Production build, lint and all 423 tests passed.

## December 20 — Visual polish pass (buttons, tooltips, sidebar motion, modals, settings rows)

- Visually verified the fictional `/demo` workspace in Chromium (`agent-browser`) against the local Vite dev server and development backend (`stoic-narwhal-224`) at `1440×900`, `820×1180`, and `390×844` in both dark and light appearances:
  - **Sidebar & dark root canvas**: Verified `html` computed background is `rgb(25, 25, 23)` in dark mode (eliminating the `#f6f5f3` flash), smooth `220ms` CSS width/margin collapse/expand with icons anchored on a single vertical axis, no tooltip popup on the collapse/expand chrome button, sleek dark-surface collapsed nav hover labels, and a proportional `26px` collapsed profile avatar.
  - **Buttons, tooltips, and `InfoTip` popovers**: Verified warm-glass outline buttons (`8px` radius, hairline border, top specular highlight, active press scale), circular glassy hover rings on icon/info buttons, calm dark/light `.info-popover` disclosure cards on Credit scores (`About PDF imports`) and AI connections (`About access keys`), and clean `6px` spacing beside `Import PDF`.
  - **Profile menu**: Verified the divider and tinted `--negative` hover on Sign out / Exit demo in both dark and light appearances.
  - **Dashboard**: Verified full-bleed edge-to-edge rows and dividers on `Upcoming recurring` with inline outflow-only due summary (`$167.34 due this month`), `LayoutGrid` icon on `Customize`, and clean wrapping at `390×844`.
  - **Forecast modal**: Verified `Save a new scenario` renders flush with `.modal-heading` after removing duplicate `.forecast-modal-content` padding and adopting the shared `Field` component.
  - **Settings & Credit scores rows**: Verified roomier `38px` Merchant rows with clickable transaction-count pills (`13 transactions ↗` on desktop, compact `13 ↗` at `<= 960px` so tablet and phone names stay untruncated), unified labeled `Edit` buttons across Merchants, Tags, Rules, Categories (with group `+` left of `Edit` so every `Edit` button aligns down one vertical column), and Credit scores history, plus nested `Merge into another merchant` inside `MerchantEditor` and `Delete tag` confirmation inside `TagEditor`.
- Validation: `npm run lint` (`tsc -b --force` + ESLint `--max-warnings 0`), `npm test` (57 files, 423 tests), and `npm run build` all passed after the final edits.
- Remaining limits: Visual verification ran in Chromium (`agent-browser`) against `/demo`; real macOS/iOS Safari visual playback and signed-in production data were not exercised in this pass.

## November 5 — Security hardening

- `npm audit`: 0 vulnerabilities (previously 14: five high and nine moderate).
- `npm test`: 421 tests passed across 57 files. `npm run lint` and `npm run build` passed. The focused file-security regression exercises foreign-owner rejection, authenticated receipt bytes/no-store headers, blocked arbitrary-storage-ID imports, size/origin limits, receipt-file rotation, revoked sessions and clearing with an active import.
- Deployed to development `stoic-narwhal-224`. The real Convex runtime successfully sealed one existing Plaid credential and one existing SimpleFIN/Lunch Flow credential. A DNS-pinned public website logo request succeeded; its temporary file was removed.
- Production maintenance required an explicit approval after automatic review rejected the combined migration/deletion command. That command did not run, but the hourly sweeps it would have triggered fired on their own at 23:03:33 UTC, right after the first production deploy registered them and about two minutes before approval: `accountDeletion:deleteBatch` ran 323 times until 23:03:51, removing expired anonymous demo accounts (at most 200, the sweep's cap; the exact count was not recorded). The sweep selects only `isAnonymous` users, and both personal accounts remained afterward. Drew then approved encrypting the two legacy tokens (2 sealed) and enabling future 24-hour guest/seven-day import retention. A default-off `SECURITY_RETENTION_ENABLED` switch now makes cleanup activation explicit, so a first deploy on any other existing deployment cannot repeat this.
- Production preflight: existing sealing key is valid; two unsealed Plaid tokens need migration and no receipts currently need rotation. No credential values or financial records were printed. Netlify is linked to `dlev02/Marten` on `main`.
- Final sign-out returns to the home page. Demo startup and exit clear the isolated demo flag and return to normal sign-in.
- Shared-browser A→B QA observed DOM changes during B signup/onboarding: no A profile name or private fictional merchant appeared; B’s workspace was empty. Browser QA uses two fictional development accounts in a clean browser and the built app's production CSP. A reviewed one-row CSV created its account and completed its server-side import through the authenticated upload action.
- Receipt upload and download succeeded in the browser; downloaded bytes matched the upload, and no attachment anchor exposed a reusable storage URL. The unverified-consent Allow button stayed disabled until the initiation toggle was checked with the keyboard. The full callback was visible. Screenshots inspected at 1440×1000, 1024×1366 and 390×844 in both themes; no horizontal overflow. Publishable fictional-data frames are archived at `~/Developer/release-shots/marten/2026-11-05-security-hardening/`.
- A rebuild during the first browser run deliberately invalidated earlier chunk URLs, causing stale-chunk errors and the existing automatic reload. Subsequent validation uses the settled build; this was not a CSP failure.
- Remaining proof boundaries: no real bank consent, reconnect, or transfer was attempted. Full password/OTP step-up and mandatory signup email verification remain separate authentication work; unverified consent has an explicit initiation acknowledgement.

## September 13 — Family imports, bank cutover and resilient connection UI

- Inspected the supplied Expense spreadsheet template directly: row 2 contains Month, Date, Amount, Category and Notes; no expenses are filled in. Browser upload detects row 2 and reports the empty sheet without phantom transactions. The original workbook was not edited.
- A fictional filled copy of that workbook produced six ready rows and two rejected invalid dates. Tested full Excel dates, Month/day/year, refunds, zero amounts, multiline notes, repeated expenses, category creation and an explicit destination account. Saving survived reload; retry inserted zero and skipped all six saved rows. Category-only entries do not invent a merchant or auto-match bank purchases.
- Edge/Playwright on an isolated local Convex backend exercised desktop 1440×1000, tablet 1024×1366 and phone 390×844 in light/dark themes. Page identity, nonblank content, no framework overlay, no page errors, and no document overflow passed. Advanced import mappings/help are collapsed; Plaid setup is a separate step with Back. Final screenshots were visually inspected after theme transitions settled.
- A fictional personal login saw Plaid first when eligible but unverified; verification was required and no email was sent. A local self-host configuration exercised the history control without calling Plaid. A fictional sheet ending today selected After spreadsheet history and tomorrow's date automatically. History suggestions are per owned account; multiple accounts are not silently conflated. Backend tests cover cutoff boundaries, corrections, email-purpose isolation, OAuth cutoff persistence, ownership, category-only matching and retry safety.
- Source filtering isolated six spreadsheet entries; bulk Hide from reports saved. Offline/reconnect showed and cleared the non-blocking notice with a transaction form's draft retained. The real error component displayed the concise refresh state with technical details collapsed. The real Avatar component measured 26×26 for five bank marks in the institution-row stylesheet.
- Validation: 351 tests across the 47 non-PDF suites passed, plus a focused rerun of all five error-message tests after copy edits. Typecheck, ESLint, production build and whitespace checks passed. The full suite also exposed three PDF-reader failures (`hashOriginal.toHex is not a function`) in the existing credit PDF suite on both available Node 24 runtimes; those unrelated failures remain unresolved.
- Local Convex schema/functions deployment succeeded, including the history lookup index. No production deployment, real bank connection, bank transaction write or email send was performed. Live provider consent and deployment-interruption behavior remain outside this local simulation.
- Impeccable harden/clarify/polish guidance and the frontend design/testing skills informed the final pass. Mobbin was registered and OAuth login succeeded; its tools were unavailable in this active task, so no Mobbin reference review is claimed.

Screenshot evidence is stored outside the repository in the session's Codex visualizations folder: `marten-import-tablet.png`, `marten-import-phone.png`, `marten-connect-phone.png`, `marten-icons.png`, `marten-refresh.png`, and `marten-offline.png`. All displayed finances are fictional.

## September 13 — Complete starter categories and institution-row spacing

- New and reset workspaces now receive 77 categories across 15 groups: 6 income,
  68 expense and 3 transfer categories. Removed the suggested-category banner
  and its unused mutation. Existing workspaces keep their names, disabled
  choices and deletions; initialization remains idempotent.
- Every starter category uses existing illustrated artwork. A regression check
  caught the old ferry emoji fallback, which now uses the travel illustration.
  Credit-card payments and loan principal remain transfers, excluded from
  spending. Ownership and preservation checks passed.
- Reviewed a fresh fictional demo at 1280px desktop, 1024px tablet and 390px
  phone widths, including light and dark appearance. Food, transport and travel
  groups fit without horizontal overflow; the extra banner is gone.
- Institution account links now have 12px horizontal padding and a 44px minimum
  height. A temporary DOM-only fictional bank fixture exercised the actual
  stylesheet at desktop and phone widths in both themes; measured 12px insets
  and a 44px row, with no phone overflow. No bank records were changed. The
  quiet Disconnect action remains intentional and retains confirmation.
- Final checks: 336 tests across 47 files, typecheck, lint, production build
  and whitespace checks passed. Development backend deployment succeeded.
  The authorized production backend release to `confident-kiwi-9` also
  succeeded after a dry run; schema validation passed and no indexes were
  deleted. Account-holder Lunch Flow connection testing remains outstanding.
  Evidence includes `/tmp/marten-categories-expanded-light.png`,
  `/tmp/marten-category-food-transport-phone.png`,
  `/tmp/marten-categories-tablet-dark.png`,
  `/tmp/marten-bank-row-padding-light.png` and
  `/tmp/marten-bank-row-padding-phone-dark.png`.

## September 13 — Dashboard spending card header

- Moved “View cash flow →” into the shared panel header, replacing the redundant
  month label, and removed the footer link and divider. The chart and legend
  fill the remaining card height so they stay centered beside taller widgets.
- Reviewed the fictional demo at 1440×1000, 1024×1100, and 390×844 in light and
  dark appearance. Header labels fit, the footer is gone, and category hover
  still highlights the matching donut segment. Keyboard activation of the
  header link opened `/cash-flow`.
- Passed `npm run typecheck`, focused ESLint for `src/features/Dashboard.tsx`,
  and `git diff --check`. No finance logic or backend behavior changed.

## September 12 — Visual refinement pass (reports basis, dashboard customizer, statements, support, buttons)

- Reports and Cash Flow: the "Based on N transactions…" footnote at the page
  bottom is gone. The chart panel header now shows "N transactions" with an
  `InfoTip` whose tooltip explains that pending, hidden and transfer entries
  are left out. Seen in the demo Reports page at 1280×900; the tooltip reuses
  the IconButton tooltip styling.
- Dashboard customizer: the dialog mirrors the dashboard's two-column grid
  (`SortableList layout="grid"` with rect sorting, Cash flow spanning both
  columns, unchecked sections dashed). Dragged Net worth into the second column
  and back in the demo; arrows and checkboxes still work.
- Recurring: the "No statements due this month" empty state sits inside a
  panel like the schedules above it. The demo has statements, so this was
  verified through the markup change only.
- Investments: the SimpleFIN note is prose again, so its Bank connections
  link stays inside the sentence instead of a second flex item running off
  the edge; an empty Holdings allocation shows one sentence instead of two
  separated lines. Verified in code; the demo portfolio has holdings.
- Rules: the search row is hidden until a rule exists, matching Tags.
- Support (in-app): the statement steps down to 22–26px under the page title
  and the art is slightly smaller, so the page reads title → statement → body.
- Preferences → Appearance: 20px of room between the sidebar-labels switch and
  the Theme field. Danger buttons keep their coral fill on hover (previously the
  default hover turned them grey with unreadable ink); checked on Delete tag.
- Transactions reviewed at 1280×900 in dark appearance: no changes needed.
- `npm run lint` and `npx vitest run` (45 files, 320 tests) pass.

## September 12 — Start fresh, investment activity, rule editor, feedback, Discover statements

- `clearWorkspace` (Preferences → Start fresh) empties every owned table in
  batches, revokes Plaid items, keeps the profile, sign-in, reminder and
  assistant preferences, and re-seeds default categories. Covered by
  `convex/workspaceReset.test.ts` (typed confirmation, other user untouched,
  receipt storage deleted, guest refusal). Exercised in the browser only as a
  guest, where the panel explains that the demo cannot be cleared; the signed-in
  path is covered by the backend test rather than a live account.
- Investment account activity is off by default. `simplefin.test.ts` shows a
  brokerage import saving the balance but no transactions, then importing two
  rows once the preference is on, and `removeInvestmentActivity` deleting them
  together with their two merchants. The Preferences toggle, inline "Remove
  them" note and "Import past activity" backfill were reviewed in the demo
  workspace, which has no bridged investment accounts, so the note and backfill
  button were verified through their conditions and the backend tests only.
- Rule editor: conditions sit on one row (field · comparison, value beneath)
  and each change is a switch row that unfolds its controls; the enabled switch
  appears only when editing an existing rule. Created "Costco runs" in the demo
  with a typed new merchant, cleared tags, hide, reviewed and no splits; the
  list showed "Rename to Costco Wholesale · Clear tags · Hide transaction ·
  Mark reviewed · Remove splits" and the merchant was created on save, not on
  cancel. Reviewed in dark and light appearance at 1280×900 and at 768×1024,
  where the columns stack and the enabled switch moves under the name field.
- Feedback dialog: device details are offered for all three kinds so the
  dialog keeps one height when switching tabs, and the three segments share
  the bar equally. Confirmed by switching to An idea at 1280×900.
- Discover statements: PDF text is rebuilt in reading order from glyph
  positions before matching, and the label pattern accepts "FICO Score 8 based
  on TransUnion data:" plus two-digit "AS OF" years. A real March 2026 Discover
  statement (not committed) now suggests 763 · TransUnion · FICO Score 8 ·
  2026-02-25; `creditPdf.test.ts` and `creditScoreImport.test.ts` cover the
  reordering and label variants with fictional text. Capital One statements do
  not print a score, so nothing changes there.
- `npm run lint` and `npx vitest run` (45 files, 320 tests) pass.

## September 12 — Production release routing

- Netlify production tracks `main`; automatic builds are enabled. Released
  commits through `013c968` by fast-forwarding and pushing `main`, which
  automatically started production deploy `6aa5d91789ac8a000859ae13`.
  Netlify confirmed it published successfully at 22:59 UTC.
- Deployed the committed Convex backend to production `confident-kiwi-9`;
  schema validation and deployment completed successfully. This supersedes
  the earlier development-only release status below.
- Persistent backend CI credentials remain unconfigured pending explicit
  approval; frontend automatic deployment requires no additional grant.

## September 12 — SimpleFIN categories and institution logos

- Added optional category/extra-category and numeric/extra MCC parsing, strict
  four-digit code validation, and Fuel mapping with legacy Gas fallback.
  Re-import enrichment preserves reviewed rows, explicit category edits, splits,
  and existing categories. This does not invent categories when hints are absent
  or backfill all historical transactions. No real provider payload was inspected.
- Bundled unchanged first-party Capital One, Schwab, Fidelity, and Amex icons;
  exact-name aliases remain local and unknown brands keep initials. Observed
  Schwab and Amex in demo account rows in light/dark appearance, inspected the
  Capital One/Schwab assets, and verified Fidelity/Amex image loading in-browser.
  Phone/tablet account layouts were not separately retested for these asset changes.
- All 313 tests across 44 files, lint, typecheck, build, and diff checks passed.
  Convex development push to `stoic-narwhal-224` succeeded. No production code
  deployment or transaction recategorization was performed.
- Confirmed SimpleFIN has no documented statement-balance/minimum/due-date
  fields; Marten already supports manually entered statement reminders. Plaid
  Liabilities supplies these fields where supported. Updated SimpleFIN guidance,
  asset provenance, and public FAQ to describe the limits.

## September 12 — Support copy and hosting badge

- Folded the voluntary-donation note into the introduction shared by public
  and in-app Support; removed the separate note and its unused styling.
- `npm run typecheck`, focused Prettier checks, and `git diff --check` passed.
  Reviewed the local public Support page at desktop, 820px, and 390px widths
  in light appearance. Dark appearance and the authenticated screen were not
  separately reviewed. The copy change has not been published.
- Disabled `built_with_badge_enabled` on the `marten-money` Netlify project.
  The API returned `false`, and reloading the live Support page confirmed the
  injected Powered by Netlify badge was absent. This project-wide setting
  takes effect without a frontend deployment.

Final assembled-app checks were completed on **September 11, 2026** using fictional Taylor and Morgan workspaces. This record distinguishes automated checks, observed browser behavior, development configuration, and remaining release work.

## September 12 — Production launch configuration follow-through

- Verified production `confident-kiwi-9` directly. Corrected `SITE_URL` to
  `https://marten.money`; added `PLAID_REDIRECT_URI=https://marten.money/` and
  a cryptographically random 32-byte base64 `CREDENTIALS_KEY`. Existing keys
  were preserved and no secret values were written to source or this record.
- Confirmed the production sender, explicit Plaid production mode, and a
  two-address household allowlist. Secret presence was checked without
  exposing values; this does not establish successful live bank consent.
- Brevo reports `marten.money` verified and authenticated, all required DNS
  records valid, and `noreply@marten.money` active after domain authentication.
  No real password-reset message was sent in this pass.
- `www.marten.money` returns a 301 to the apex. Google DNS over HTTPS resolves
  the apex to Netlify's `75.2.60.5`; HTTPS at that address returns 200 with
  certificate validation. The local system/browser resolver returned NXDOMAIN,
  so ordinary browsing on this machine was not yet confirmed.
- Validation: all 310 tests in 44 files passed, `npm run lint` (including
  typecheck), `npm run build`, and `git diff --check` passed. The existing
  local marketing site rendered and its desktop screenshot was reviewed.
  This was a release/configuration check, not a new full responsive UI audit.

- Release follow-through: PR #2 merged and Netlify published the matching
  `main` revision. Convex production deployment completed with schema validation
  and no index deletions. Plaid's existing application showed one connection;
  the operator confirmed the application, and its dashboard saved and rechecked
  `https://marten.money/` under Allowed redirect URIs.
- Runtime verification caught a missing Netlify build variable: the deployed
  entry bundle threw before rendering because `VITE_CONVEX_URL` was absent.
  Set that public build variable to `https://confident-kiwi-9.convex.cloud` for
  all deploy contexts. Future Git builds must retain it; HTTP 200 and a successful
  hosting build alone do not establish that the app rendered.

## September 12 — Codex Security pass and remediation

- Codex Security Standard scan `418563a6-73ee-4fea-a14a-36f61039804d`
  reviewed current frontend and backend product source, authentication, ownership,
  provider credentials, uploads, browser/remote agent consent, parsers, exports,
  and deployment configuration. Independent baseline and architecture reviews
  were reconciled with parent source checks. Daybreak Blue access was confirmed.
- Two source-backed findings: missing SPA framing protection (medium), and an
  email-only Plaid household allowlist accepting an unverified signup address
  (low; conditional provider quota/cost impact, no existing-user bank disclosure).
  No cross-owner read/write bypass was identified in reviewed finance operations.
- Framing: Netlify and Vite local/preview responses now set
  `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`.
  An isolated browser at `http://127.0.0.1:5174` received both headers with HTTP 200
  on `/sign-in`, `/agent-authorize`, and `/settings/preferences`. All three routes
  were blocked when embedded from an `about:blank` foreign-origin harness;
  the sign-in and privacy pages remained usable as top-level pages. No real
  OAuth grant, sign-in, bank consent, or financial record was submitted.
- Plaid: both status and link/exchange authorization use the shared guard's
  trusted Auth email-verification timestamp. New regression tests failed before
  the fix and pass afterward. They cover unverified matching addresses, new and
  update Link requests, exchange refusal without provider calls, legitimate
  verified access, verified nonmembers, an unset allowlist, and preserved sync/
  disconnect access. The real installed Password provider ignores forged signup
  verification flags; requesting a reset does not verify ownership, while
  successful redemption of the mocked email code does. All delivery/provider
  traffic in these tests is mocked and all data fictional.
- Validation: `npm test` passed **310 tests across 44 files**; `npm run lint`
  (including typecheck), `npm run build`, and `git diff --check` passed.
  `convex dev --once` confirmed the selected development deployment and completed
  successfully. Production backend and public hosting were not changed.
- Privacy/FAQ copy now describes the existing in-app account deletion and
  SimpleFIN position imports. Sensitive-contact placeholders fall back to the
  existing private-reporting URL rather than public issues. Reviewed rendered
  privacy text at desktop, tablet and phone widths in light/dark appearance;
  this was a targeted content check, not a full visual redesign audit.
- Compatibility: on an email-restricted deployment, an existing unverified
  allowlisted account must complete the emailed password-reset flow before new
  linking/reconnecting. Existing owned imports and disconnect remain available.
  Configure working reset email delivery before relying on restricted mode.
- Limits: source review does not certify production environment values, hosting
  headers, provider/platform encryption or egress, storage URL lifetime, backup
  access, dependency advisories, or the absence of every vulnerability. SimpleFIN
  application-level sealing is optional; Plaid tokens rely on private backend
  storage/platform controls. Supporting tests were selectively reviewed and run;
  raster artifacts and historical prose were not comprehensively audited.

## September 12 — UI verification pass (add-account, recurring, drilldown, reveal, logo drop, error boundary)

- Verified six previously unreviewed UI changes in the fictional demo with the
  `agent-browser` CLI at 1440×900 in light and dark, plus 390×844 where noted.
  Screenshots were inspected for each step. Defects found were fixed in the
  owning files and re-verified.
- Add account → Connect a bank: Plaid and SimpleFIN render as two identical
  `.connect-provider` rows (icon, title, one-line note, arrow) separated by an
  “or” divider; both are disabled and dimmed in the demo, and the notice reads
  “This demo uses fictional finances. Exit demo and sign in to connect your own
  bank.” Confirmed in light and dark. The `restricted` path (Plaid hidden and
  the hero copy generalized when `PLAID_ALLOWED_EMAILS` excludes the user) was
  verified by reading `api.plaid.status` and `npm run typecheck`; it was not
  exercised in the browser because the env cannot be set there.
- Recurring rows: found the inline meta rendering as “Monthly·Gold Card·”
  because `.recurring-row .row-title small { display: block }` outranked
  `.recurring-row-meta { display: flex }` and dropped the gap. Raised the
  selector’s specificity and grouped each separator with the item after it, so
  a wrapped phone line never ends in a dangling dot. Desktop now reads
  “Monthly · Gold Card · [icon] Subscriptions” on one line with no extra
  whitespace; at 390px it wraps to “· [icon] Subscriptions” with document
  scroll width equal to the viewport. Checked light and dark.
- Reports and Cash Flow drilldown: clicking the Rent breakdown row opened the
  panel with Total $14,100.00, 6 transactions, average and largest $2,350.00,
  first Apr 11 and last Sep 6, 2026, a Sort control, and six rows. Escape
  cleared it; Tab to the row’s name button and Enter reopened it; clicking the
  same row again cleared it. Clicking a transaction opened the details drawer
  with Previous/Next; Escape closed only the drawer. Sort “Date · oldest”
  reordered the list to Apr 11 first. Donut slices selected on a real click on
  the ring (agent-browser’s bounding-box click lands in the donut hole for the
  largest slice, which is a test artifact, not a defect); legend rows selected
  and toggled. Cash Flow showed the same panel for September Rent (1
  transaction). Phone width used the two-column stats and hid the account
  column with no overflow. Also added a 5px gap after the category emoji in
  breakdown tables, which had been touching the name.
- Net-worth reveal: on Accounts, changing the period shows the loading state
  until history arrives, then the remounted chart sweeps from `scaleX(0)` to
  `1` in about 750ms (0.33 → 0.63 → 0.78 → 0.90 → 0.95 → 0.99 → 1.0 sampled
  every 90ms). On Dashboard the Select change replays immediately (0 at 52ms,
  0.39 at 150ms, 0.66 at 250ms, 0.88 at 400ms, 1 by 800ms). Partial-line
  screenshots were captured by freezing the clip rectangle at 0.33 on both
  pages (Accounts light, Dashboard dark); axes stay in place during the sweep.
  Resizing the viewport to 1200×800 and 1100×800 left the rectangle at
  `scaleX(1)` with no `chart-reveal-start` class, so it does not replay.
  Reduced motion is handled in `useReveal` (returns “done”) and in
  `charts.css` (no clip or transition under `prefers-reduced-motion`).
- Merchant logo: “Upload image” hovers like its siblings (same 38px height,
  hover background and muted border). Synthetic `dragenter`/`dragover` with a
  `DataTransfer` file showed “Drop image to upload”; found the overlay label
  colliding with the dimmed buttons beneath because the upload label is
  positioned and painted above it. Gave the overlay an opaque accent tint and
  `z-index: 1`; it now reads as a clean panel inside the dashed border in both
  themes. Dropping a text file showed “Choose a JPEG, PNG, or WebP image up to
  2 MB.” and cleared the drag state; dropping a 1×1 PNG cleared the error and
  showed a blob preview with “logo.png · Preview above. Save merchant to
  apply.” `dragleave` cleared the state. Paste uses the same `acceptFile`
  validation (read only; the clipboard cannot be scripted here).
- Error boundary: reviewed only. `RouteErrorBoundary` wraps the routed tree
  inside Shell’s Suspense with `resetKey={location.pathname}`, stale-chunk
  errors reload once per minute via sessionStorage before falling back to the
  explanation screen, `RouteErrorScreen` is the router `errorElement`, and
  `main.tsx` listens for `vite:preloadError`. `.route-error*` styles and the
  `/marten-mark.png` mask asset exist. The error screen was not rendered in a
  browser because that requires editing Shell or App.
- Checks: `npm run typecheck` passed; `npx vitest run convex/plaid.test.ts`
  passed 26 tests; focused ESLint (`--max-warnings 0`) and Prettier passed on
  `Recurring.tsx`, `recurring.css`, `reports.css`, and `settings.css`. Nothing
  was committed.

## September 12 — public site, feedback, support, error screens

- Added the public site (`/`, `/faq`, `/privacy`, `/terms`, `/security`,
  `/about`, `/support`) and moved the app home to `/dashboard`. In the Claude
  browser pane at desktop width, the landing page rendered the hero with the
  dashboard screenshot, the four "day" beats with their screenshots and the
  sticky time rail, the petrol "night" section with the header and footer
  recolored, the story, the closing call to action, and the footer. Checked
  dark appearance (hero, a beat, FAQ) and a 375px phone viewport (hero, a
  beat, the night section, and the comparison table stacked into labelled
  blocks). FAQ, Privacy, About, and the in-app Support page rendered with
  their side navigation and search.
- Product screenshots in `public/site/` were captured from the fictional demo
  with `agent-browser` at 1440×900, 2× scale, light and dark, then trimmed and
  converted to WebP; the Reports shot shows a real Shopping drilldown. The
  Open Graph image was rendered from an HTML source page at 1200×630.
- Feedback: opened Support → "Report a bug or share an idea" in the app; the
  dialog showed the kind switcher, title, details, and the device summary
  ("Chrome 152 on macOS · 1024×768 at 2x · light appearance · Self-hosted ·
  build 0.0.0+6d6a156"). The GitHub hand-off URL was not followed (the repo is
  still private).
- Error handling: `RouteErrorBoundary` wraps the routed pages and the router
  has an `errorElement`; stale-chunk errors reload once. Reviewed by code,
  not reproduced in a browser.
- `npm test` (306 tests, 43 files), `npm run typecheck`, ESLint with zero
  warnings on the new files, and `npm run build` passed; the direction
  contract comment survives in `dist/index.html`.
- Not done here: `npx convex deploy` and the Netlify deploy were blocked by
  the session's command policy and remain for Drew, as does the domain
  purchase.

## September 12 — account deletion

- Added self-service account deletion (Settings → Preferences → Delete account) with a typed `DELETE` plus sign-in email confirmation and a batched backend sweep. `npx vitest run convex/accountDeletion.test.ts` passed 4 tests: two seeded users across every user-owned table, the auth tables, and stored blobs; the scheduled sweep (Plaid revocation mocked, then rescheduling batches over 90 transactions) left no rows, blobs, sessions, tokens, codes, rate limits, verifiers, or authorization requests for the deleted user while the other user's rows, blobs, and sign-in survived; a failing Plaid `/item/remove` still completed deletion; wrong confirmation or email was refused without scheduling work; anonymous guests were refused. `npm run typecheck`, focused ESLint, and Prettier passed for the touched files. The dialog was not exercised in a browser during this pass.

## September 12 — demo banner stacking

- Follow-up: Drew's screenshot on port 5176 demonstrated that the layering-only
  change still allowed the document/banner to rubber-band across the fixed
  sidebar. Added `overscroll-behavior-y: none` to the root only while the app's
  demo banner exists. On port 5176, confirmed the computed root value was `none`,
  normal scrolling reached 644.5px, and repeated upward scrolling returned to
  an intact banner at the top. Inspected the resulting dashboard screenshot.
  This supersedes the earlier layering-only fix; physical trackpad verification
  in Aside remains outstanding.

- Raised the sticky demo banner from layer 24 to 31, above the fixed desktop
  sidebar (30) and mobile header (25), while retaining modal navigation above it.
- In the fictional demo, scrolled Transactions and Accounts down and back past
  the top boundary; inspected laptop light/dark screenshots, tablet dark
  (820×1180), and phone light (390×844). The banner remained readable, and the
  phone navigation overlay still covered it correctly and dismissed with Escape.
  Browser-computed layers confirmed banner 31 and desktop sidebar 30, with the
  sidebar starting beneath the 59px desktop banner. Restored light appearance
  and the default viewport.
- CSS parsing and focused diff whitespace checks passed. Native trackpad
  elastic overscroll was not reproduced by automated scrolling; the stacking
  defect is corrected, but that exact physical gesture remains unverified.
  No TypeScript or business logic changed; the full suite was not rerun.

## September 12 — design-system documentation

- Created root `DESIGN.md` from the current working CSS, shared components,
  brand/category documentation, product guidance, and the existing Mobbin
  refinement review. Added `.impeccable/design.json` with seven visual specimens
  and metadata, plus `docs/design/claude-design.md` with official-source setup
  guidance and a Marten-specific handoff brief. Linked the system from contributor
  entry points and marked the earlier visual specification as historical.
- Validation: all 34 light/dark color values matched `src/index.css`; all
  component token references and seven preview mappings resolved. The eight
  canonical Markdown sections were in order; 166 local links across the design
  document and related contributor documentation resolved. Formatting checks
  passed for the three new artifacts, and changed-document diff whitespace
  checks passed.
- Browser reference check in the fictional `/demo` workspace: inspected the
  desktop dashboard in light/dark appearance, tablet dark at 820×1180, and phone
  light at 390×844. Neither sampled narrow layout had outer horizontal overflow.
  Computed dark colors and the primary button's 36px height, 13px type, and 6px
  corners matched the reference. Inspected a transaction drawer and its nested
  calendar; Escape closed the calendar while retaining the drawer, then Close
  dismissed the drawer. No transaction values were changed. Restored light
  appearance and removed the temporary viewport override.
- Limits: this was a documentation/reference pass, not a full regression or
  accessibility audit. Runtime application code was not edited, so the full
  application test/build suite was not rerun. The public landing page currently
  hit an existing Vite/Lucide `Github` export error; public-site type/layout rules
  were extracted from source, not visually accepted here. Aside was not running;
  Codex's browser supplied the demo observations. No system was uploaded,
  synchronized, or published in Claude Design, and its imported behavior has
  not been tested.

## September 12 — custom category library

- Replaced the 21-icon Fluent presentation catalog with 89 original Marten SVG pictograms in 11 collections, with 106 portable emoji mappings and coordinated light/dark assets. Drew selected the generated style direction. Read-only Monarch category settings informed general-purpose coverage; no account data was changed.
- Inspected all collections in the local review sheet at 64px and 24px on light/dark backgrounds. The pass led to brighter dark artwork, a corrected avocado contour, and a joined hammer handle. The regenerated dark palette was visibly confirmed in the lower collections.
- In the fictional demo at 1280 × 900, opened Add category, searched “video games,” moved focus to Gaming with ArrowDown, and selected it with Enter; the trigger displayed Gaming. The expanded catalog and collection control rendered. Initial clipping inside the dialog was observed and prompted a final body-portal/modal fix.
- Final browser validation was blocked by automatic approval review: “Your workspace is out of credits. Add credits to continue.” The final portal change, collection selection, wheel scrolling, save/reload persistence, tablet/phone layouts, and full dark-theme interaction remain unverified. Do not treat the code change as proof these checks passed.
- Focused category tests passed (3). The full suite reported 263 passed and 3 failed; all three failures were in concurrent `convex/accountDeletion.test.ts` work (missing `providerSecurityId`). Full build was blocked by account-deletion type errors and concurrent site/support errors (missing `Feedback`, `Github` export, and `Landing.tsx` types). Initial lint reported six unused-import warnings in `Reports.tsx`; focused lint for the changed category components/helpers/preferences/search/FAQ passed. No release or publication was performed.

## Final checks

| Check               | Observed result                                                                                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Automated suite     | `npm test`: **245 tests across 34 files passed**. Concurrency is capped at four workers while retaining test isolation.                                                                                                                     |
| Types and lint      | `npm run lint` passed, including the application TypeScript check and ESLint. The backend TypeScript check also passed.                                                                                                                     |
| Production build    | `npm run build` passed. Routes, spreadsheet parsing, and PDF parsing are split into separate bundles; PDF.js loads only for PDF import.                                                                                                     |
| Development backend | Convex confirmed the assembled schema/functions ready on `stoic-narwhal-224` at 09:38:51 America/Chicago, including OAuth/MCP, reminders, recurrence detection and the unconfigured Sophtron adapter. Backend type checking passed.         |
| Rendered UI         | Actual interactions and opened screenshots covered desktop, landscape/portrait tablet, and 390px phone layouts in both appearances. The final desktop pass used a 1536×1024 fine-pointer browser.                                           |
| Design comparison   | [Fidelity ledger](design/qa/fidelity-ledger.md) compares the original concepts with the implementation. The later [Mobbin review](design/mobbin-review.md) records 26 inspected previews from 19 apps and the concrete refinements adopted. |

The tests cover money conservation, signed cents, refunds, splits, complete-period reporting, date boundaries, ownership, ordered rules, provider retries, recurrence matching/detection, imports, search destinations, authentication helpers, demo isolation, investment calculations, forecast scenarios, credit-history validation, reminder consent/deduplication, Sophtron normalization, brand matching, and agent permissions/token lifecycle. Mocked provider tests do not establish live bank behavior. An earlier unconstrained run hit two five-second timeouts under worker contention; the bounded final run passed all tests.

## Later refinement pass

- September 11 evening pass (fictional QA workspace, Claude Browser): linked hover between legend rows and treemap cells/donut segments with a 12-color palette; the treemap stays fixed while its value list scrolls; report chart bodies no longer show a horizontal scrollbar; the transaction drawer's recurring links moved into a section after the editable fields with a merchant **Rename** link beside the transaction count; merchant logo options render as three equal buttons; recurring totals tween; forecast sliders update the projection on a 90ms trailing delay; whole-screen loading is vertically centered; settings navigation shares the sidebar hover; dashboard customization applies immediately; credit-card statements due this month appear under upcoming recurring with a per-account planned-payment preference; Plaid merchant names are cleaned and lone-word account nicknames defer to the official name; Monarch Money CSV exports are detected with negative-expense mapping; unexpected server errors render as plain sentences. A follow-up pass in the fictional demo workspace measured the sidebar brand row and page header sharing a 103px centre line in both expanded and collapsed states, the command palette at 691px wide with its focus ring on the whole control, no clipped category or account labels at 1900px, real wheel scrolling inside the category picker (scrollTop 0 → 300), the category icon picker opening on click with search and an any-emoji field, Sankey hover highlighting with a tooltip, the treemap staying fixed while its value list scrolled, the Recurring list showing each schedule's category, and the Gold Card statement (due Sep 18, $1,946.00) listed under Upcoming recurring. `npm test` (250), `npm run lint`, and `npm run build` passed after these changes. After the September 12 Monarch import work (tags, review state, IDs, account/category choices, balance export, cross-source matching, bank-sync adoption, account merge, attach-receipt flow, file-format guide and template), `npm test` (257), `npm run lint`, and `npm run build` passed at 08:24; a later run after the last copy edits passed `npm test` (262) while lint and build reported errors only in `src/features/Reports.tsx` and `src/site/siteConfig.ts`, which another session was editing at that moment and which this work did not touch.

- Sign-in and signup now use direct headings and a compact demo action beneath the form. The final sign-in, grouped command palette, credit-history empty state, and bank score guide were opened and inspected. Search arrow keys moved the active result; Enter on “category icons” opened the exact appearance preference.
- Rapid viewport changes covered 1512, 1220, 1100, 990, 820, and 780 pixels. After two animation frames, the net-worth curve retained an 8px gap before the rendered right-axis labels at every width. The sidebar collapse button stayed at x=181 and the search shortcut at x=182.1875. This is an observed resize check, not a frame-time benchmark on every device.
- The settings rail remained at y=88 before and after scrolling with the sticky demo banner. Profile photo actions shared the same top position and 36px height; choosing a preset and restoring initials worked.
- A forecast slider changed retirement age from 66 to 67 with ArrowRight. A pointer drag changed return to 10.5%; entering 6% afterward, saving and reloading retained both 67 and 6%. Both numeric fields and sliders remain available.
- Illustrated/system category style persisted after reload; selecting the avocado illustration retained the original emoji value in the category editor. The generated catalog produced 3,459 locally served brand icons, with reviewed Trader Joe's and Walgreens fallbacks.
- The Last month preset applied to Transactions and appeared in its toolbar. The credit score editor exposed a text field with a numeric keyboard rather than native steppers. The four-bank guide retained separate source/model/date guidance.
- Forecast, Credit scores, Preferences and AI connections were captured at 820×1180 and 390×844 in both themes with zero outer horizontal overflow. Settled screenshots were inspected, including the palette, profile actions, forecast and narrow settings. Captures are under `output/playwright/marten-final-*`; only fictional data was used.

## Authentication, profile, and demo

- Browser sign-up/sign-in, sign-out, refresh persistence, and an authorized password-recovery email were exercised. The delivered code reset the password; the old password was rejected and the new password worked. Existing access tokens retain their normal short lifetime after session invalidation.
- Profile name, preset avatar, and initials persisted after reload. The actual photo cropper was exercised with zoom/pan; a saved 512px image persisted and was then restored to initials.
- **Explore demo**, `/demo`, and **Profile → Open demo** opened a fictional Taylor household in a separate tab. Guest changes survived refresh, and **Exit demo** returned to the normal account or sign-in page. An existing signed-in workspace retained its saved forecast while a separate guest demo ran.
- Guest authentication uses a separate tab-storage namespace. Backend tests reject guest bank access, sample clearing, and conversion to a personal workspace even if the profile is tampered with. The UI disables Plaid and explains how to sign in.
- At that check, guest records were retained in development after exit. Superseded by the November 5 retention sweep: anonymous accounts become eligible after 24 hours. Appearance preferences remain device-level preferences.

See [authentication](authentication.md) for delivery configuration and recovery limits.

## Accounts, transactions, and organization

- Fictional dashboard, account, Cash Flow, and Reports data were inspected with known account/transaction fixtures. Backend tests reconcile net worth, reporting periods, refunds, split amounts, pending/hidden/provider-removed records, and transfer treatment.
- Transaction filters, search, sorting, editing, split handling, notes, tags, bulk controls, detail navigation, and refresh persistence were exercised. Entering and leaving bulk mode retained row/header positions.
- Actual CSV/Excel files were mapped, previewed, imported, and retried. Valid rows persisted; invalid dates and duplicates were explained. Account mapping and second-row spreadsheet headers were checked. See [importing](importing.md).
- September 12 Monarch Money pass (fictional Taylor demo workspace, Claude Browser, files loaded through the dialog's file input): a Monarch-shaped transaction export with Owner, Reviewed, and Id columns was detected; "Sapphire Preferred (...1108)", "Gold Card (...3007)", and "Everyday Checking (...4821)" matched the demo accounts by last digits; "Coinbase" was listed under **Accounts in this file** with its two rows rejected until an account was chosen; **Categories in this file** listed Shopping (matched), Restaurants & Bars, Paychecks, and AI Assistants; the repeated Monarch ID counted as the single duplicate; five rows imported with "Gifts, Family" tags, a note, and reviewed state visible in the drawer. Re-importing the same rows plus one row matching the sample AMC Theatres purchase (same amount, one day apart) reported 0 imported, 1 existing transaction updated, 4 skipped, and the AMC drawer then showed the note "Popcorn night", the Movies tag, and reviewed state. A Monarch balance export switched the dialog to **Import account balances**, matched two accounts, skipped Coinbase, rejected one non-numeric row, saved 4 updates, and the Sapphire Preferred history listed $1,500.25 owed (inverted from Monarch's negative balance) while the ALL-period net worth chart extended to November 2025 and the current balance stayed $1,840.00. **Merge into another account** on the sample Gold Card moved 96 records into Sapphire Preferred (K-Food Lab now on Sapphire, five accounts remain, Sapphire's balance unchanged). The Receipts tab's **Attach receipt** action attached a PNG to the Sep 8 AMC transaction from the search list and the tab then listed it. The **What your file needs** guide and template download rendered at desktop, phone (375px), and dark appearance. The Vite dev server threw "Finance data unavailable" twice during this pass when another session hot-updated unrelated modules; a reload cleared it and the completed merge toast confirmed the mutation loop had finished.
- PNG and PDF receipts were uploaded, reloaded, downloaded with matching SHA hashes, and removed. Ownership, size, type/signature checks, removal, and orphan cleanup have backend coverage. Header checks are not a complete document sanitizer.
- Categories/groups, merchant identity and merging, tag colors, and ordered rules were reviewed. A regression proved merchant merge originally left saved report filters behind; the repaired merge retargets only the owner's matching reports and preserves other filters. The focused backend suite then passed all 16 tests.
- Search opened relevant preferences, categories, imports, and screen destinations. Drawer-to-tag navigation, repeated Search → Import opening, and focus restoration were repaired and rechecked. The tablet fixture had no Vacation-tag rows or receipts, so opening a result from those two empty lists was not established by that particular pass.

Detailed records: [organization QA](qa-organization.md), [workspace refinement](qa-refinement.md), and [desktop visual QA](design/qa/desktop-visual.md).

## Recurring schedules and cash runway

- Recurring calendar/list, manual schedules, detection review, and payment state were exercised with fictional data. Exact amount matching is the default; sign, merchant, optional account/statement text, explicit tolerance, and occurrence timing prevent an Amazon Prime schedule from matching unrelated Amazon purchases. Regression tests cover these distinctions.
- Credit accounts can store a statement due date, balance, and minimum entered by the user. Recurring labels these **Entered by you**, separately from provider fields. Statement **Mark paid / Mark unpaid** controls apply to that due date and suppress eligible reminders without changing transactions or initiating payment.
- Detection now clusters the same merchant/account/sign by amount and cadence, accepts explicit small variation, and proposes weekly, biweekly, monthly, quarterly and yearly schedules. Coverage dates, occurrence counts and tolerance are visible before review. Suggestions do not create schedules automatically.
- A final regression confirmed 99 eligible patterns are complete, while 101 patterns return the capped 100 suggestions with `complete: false`. The latter case failed before the fix. The UI and agent tools share the same completeness result.
- The cash-runway view was inspected at 1180×820, 820×1180, and 390×844 with no outer horizontal overflow. A selected $42,300 account with $25/day variable spending ended at $40,050 after 90 days. At $250/day over 365 days it ended at −$48,950 and first went below zero on February 28, 2027.
- Ten cash-runway tests cover exact cents, future unpaid activity, selected USD cash accounts, excluded currencies/types, month ends/leap years, 30/90/365-day horizons, daily closing balances, and unsafe input rejection. Card purchase schedules and separate statement reminders are excluded; a card payment must be scheduled explicitly from a cash account.

See [recurring schedules](recurring-schedules.md) and [forecast guide](forecasting.md) for assumptions and limitations.

## Retirement forecasting

- The browser saved a fictional plan starting at age 55, retiring at 65, and planning through 90, with two $4,000 trips annually from ages 65 through 84. The original assumptions showed a first shortfall at age 78.5 on March 11, 2050.
- **Apply savings** applied the minimum whole-cent solution, $2,604 more monthly savings, and the result remained funded through age 90 with approximately $100,001 in today's dollars. This is a spending-reduction assumption in the model, not additional outside money.
- The funded scenario was saved as a copy, reloaded, and compared with a retirement-at-67 scenario. Both curves and their totals were inspected. An invalid retirement age blocked Save; loading another scenario with unsaved changes required a discard decision and restored the saved values.
- The actual CSV export contained 36 annual rows, 20 years of travel budgets, and an ending future-dollar balance of $237,322.82 with no unfunded spending. The export was parsed and checked independently of the visible chart.
- Ten backend forecast tests cover monthly conservation, compounding, inflation, anchored dates, annual travel, retirement liquidity, minimum-savings solving, partial years, input validation, ownership/revision conflicts, observed baselines, and scenario removal during sample reset.
- Desktop, tablet, and phone layouts were opened and visually inspected in light/dark themes. A first-axis-label clipping issue was repaired and rechecked in the final desktop capture.

This deterministic planning model is not a return forecast, tax engine, Monte Carlo analysis, or automated advice. See the [model guide](forecasting.md) and [research](forecasting-research.md). The [Origin audit](origin-audit.md) contains product observations without private account values or screenshots.

## Investments

- Browser QA showed $234,000 across eight fictional holdings; Roth IRA filtering showed $148,000 across four holdings with 75% known-basis coverage. Missing cost basis displayed **Not provided** and **Unavailable**.
- Name/ticker search, empty results, sorting, allocation, account filtering, custom dates, and all 24 fictional activity events worked. Escape closed holding detail and returned focus to its trigger.
- Desktop, 1024px tablet, and 390px phone screenshots were inspected. After repairing table containment, document width matched the viewport. Narrow rows preserve the fund, account, and value, with full details available in the drawer.
- Tests cover complete pagination, failure preserving prior data, stable holding identity, cancellation, ownership, sample reconciliation, history coverage, currencies, basis absence, fractional precision, and month-end dates. Separate guest tests prohibit investment sync.

No real brokerage consent, live quote feed, on-demand paid refresh, or trading was performed. See [investments](investments.md).

## Credit-score history

- A fictional statement PDF suggested 742, FICO 8, TransUnion, and September 1 in an explicit review form. Saving it, manually adding 750 on September 10, and viewing the +8 change worked after reload. Editing the second score to Equifax separated the histories; deleting it retained the original TransUnion record.
- Encrypted/no-text/ambiguous documents fall back to manual entry. Browser PDF processing uses the bundled PDF.js worker; PDF bytes, extracted text, and file names are not uploaded or stored. Only the reviewed fields are saved.
- Nine focused tests cover ownership, CRUD, date/score validation, model and bureau separation, history calculations, and conservative text parsing. Real PDF.js fixture tests cover text, encrypted/no-text, and page-count limits.
- Desktop/tablet/phone light and dark layouts, the date field, and contained horizontal table scrolling were inspected. A 390px page overflow caused by the offscreen Actions heading was repaired and rechecked.

This is manually maintained history with optional local PDF assistance, not automatic access to a bank or credit-bureau score. Source research and limits are in [credit scores](credit-scores.md).

## Shared controls and appearance

- Custom calendars replaced native date inputs. Real checks covered typed dates, February 29 in leap/non-leap years, month/year menus, arrow keys, Escape/focus, Today/Clear, and a 390px phone popup. Enter commits the date without submitting its enclosing form. Nested selectors were raised above calendar popovers.
- Custom tag/merchant hex colors persisted after reload; invalid hex disabled Apply. Presets were also checked, and temporary QA edits were removed.
- Newest/oldest sorting uses one hover surface. Dashboard recent-transaction and spending rows now have padding inside their hover backgrounds; settled light/dark screenshots were inspected.
- Marten's original marten mark, wordmark, and blue accent appear in the shell/auth UI, page title/favicon, exports, email display name, and Plaid client name. Dark semantic buttons use explicit contrasting ink.
- Shared dialogs restore focus on close. A short laptop sidebar scrolls to keep the profile accessible. Theme transitions no longer fight individual control transitions; settled colors were checked. Reduced motion skips nonessential movement. Static screenshots do not establish animation frame timing or a performance benchmark.

## Provider configuration and release boundary

- Authentication routes/signing and the authorized development backend were exercised through the browser.
- Real **Plaid Sandbox** ingestion returned 14 accounts and 50 transactions; the temporary sample connection was removed afterward. Production Link-token creation returned valid tokens/expirations for bank and investment flows. Neither result establishes real institution consent or successful live bank sync.
- Webhook tests verify original-body signatures, ES256, active verification keys, a five-minute time window, modified bodies, expired keys, malformed JWTs, and unsupported algorithms. The `/plaid/webhook` route and six-hour catch-up cron are implemented; live provider delivery has not been observed.
- Secrets and signing material belong in Convex deployment configuration. `.env.local`, browser-session artifacts, caches, and build output are excluded from source control.

## Reminders, assistants and SimpleFIN

- Reminder controls were checked in fictional demo workspaces at desktop, tablet and phone widths in both appearances. Native/email delivery remains disabled for demo users. Tests exercised verified-address consent, expiration/replay/rate limits, DST/calendar eligibility, paid/paused/edited schedules, duplicate claims, and safe notification/email payloads. Browser and email calls were mocked; this pass did not send a real reminder or establish closed-tab browser delivery. See [reminders](reminders.md).
- A new fictional personal QA account completed sign-up, fresh onboarding, OAuth consent and the return through the configured localhost frontend to a local MCP callback. Live development discovery returned HTTP 200, unauthenticated MCP returned 401 with its discovery challenge, SDK initialization negotiated `2025-11-25`, tools/list returned 20 tools, and get_accounts completed with an empty owned result. An edit under read-only consent returned 403. Disconnecting the client in Marten Settings made its token return 401 on subsequent calls.
- Chrome reported no native WebMCP API. In the Codex in-app browser, a fictional personal workspace registered 16 tools with read access (14 finance reads and two navigation/filter tools). The native bridge read accounts, opened Transactions with the requested search and date range, and returned to AI connections. Turning access off removed the tools; browser editing stayed off throughout.
- A separately consented local MCP edit grant created a zero-balance fictional forecast, changed annual return from 5% to 6%, restored 5%, and read back revision 3. Refresh returned HTTP 200 with a rotated token. Immediate disconnection made the refreshed access token return 401. No test grant remains active. Automated tests additionally cover ownership, stale revisions, token replay and both supported protocol versions. No real ChatGPT/Claude account or phone client was connected. The development frontend is HTTP localhost; hosted clients still require an authorized HTTPS deployment and configured app origin. See [agent access](agent-access.md).
- SimpleFIN Bridge replaced the Sophtron pilot on September 11, 2026. From a fictional QA workspace the connect flow claimed the public demo bridge's setup token, previewed three demo accounts, imported two with 344 posted transactions, applied MCC-based categories, and surfaced the bridge's range notice on the Bank connections card. The Institutions page shows Plaid and SimpleFIN as matching cards. Nine backend tests cover the protocol client, sealed storage, redaction, rate limiting, retries, cutover, fences, removal and limits; no real bank or paid subscription was used. See [SimpleFIN](simplefin.md).

Still required before a public release or real household onboarding:

1. Have the account holder complete real Plaid consent; validate Chase, American Express, and Charles Schwab account/product coverage, balances, posted/pending transactions, available liabilities, and investment data separately.
2. Verify refresh/reconnect/disconnect, scheduled sync, and live webhook delivery for those real connections.
3. Choose the production backend and final HTTPS frontend URL, configure authentication/Plaid origins and redirects, publish the frontend with SPA routing, and exercise routes/authentication on that URL under authorization covering public publication.
4. If enabling the optional integrations, complete real reminder opt-in/delivery checks, native browser and intended MCP-client connection checks, and SimpleFIN validation against a real subscription for its explicitly configured personal owner.

The development backend and private source repository do not establish public hosting. No real bank was connected by this QA pass.

## Large spreadsheet imports — September 12, 2026

- Shared CSV/XLSX reader and transaction preview accept up to 50,000 rows and 25 MB. This also fixes Monarch balance exports being rejected by the old transaction-only reader limit before format detection.
- File parsing and preview validation run in disposable browser workers; obsolete previews are terminated. Existing sequential 100-row mutations, transaction payload limits, stable retry keys, and 20-row preview pagination remain in place.
- Focused tests: 29 passing across `src/lib/transactionImport.test.ts` and `convex/accounts.test.ts`, including full 50,000-row CSV transaction/balance previews and oversized XLSX rejection. Changed import files pass ESLint. An isolated Vite production build of the worker and client succeeds.
- Browser: fictional demo at localhost:5175 accepted a 50,000-row CSV, showed 50,000 ready / zero rejected, and advanced to page 2 of 2,500. Reviewed the rendered light-theme preview. This is preview verification, not a 50,000-row database throughput benchmark.
- Full suite: 273 passing, three failures in the existing account-deletion fixtures (missing providerSecurityId). Full typecheck/lint/build remain blocked by unrelated account-deletion test types, missing Github icon exports in support/site, and Landing.tsx narrowing errors. No import-file type errors remain.

The same browser session accepted a 50,000-row Monarch balance CSV, matched all rows, consolidated repeated account/date entries to one update, and confirmed that update saved in the fictional demo workspace.

## September 12 refinements: transactions, charts and recurring matches

Used the Build Web Apps debugging and React guidance, supplied screenshots, and Mobbin's [Monarch bulk editor](https://mobbin.com/screens/75ffa9a7-3ec0-477b-9ecc-d6af757e294d). The bulk form adopts explicit “No change” defaults within Marten's shared controls.

- Dashboard spending labels and donut slices highlight each other with pointer and keyboard focus. Active values use the center label, removing the overlapping transparent tooltip. Browser assertions verified label-to-slice, slice-to-label, keyboard focus, and gap continuity. Report donut and treemap legends retain their highlight through row gaps; Sankey retains it through empty space inside the chart and resets on exit.
- Settled screenshots were reviewed in light and dark appearances, at 1440px desktop, 1024px tablet and 390px phone widths across the affected dashboard/settings surfaces. Document width matched the viewport. Recent-transaction hover backgrounds retain horizontal padding; both AI connection notices align with their related content.
- Collapsed sidebar labels display on hover and focus. Turning the preference off and back on was exercised. Screenshot review found and corrected a Radix wrapper incompatibility with NavLink's function-valued class name.
- In a fictional demo workspace, selecting the September 10 Target and September 9 Shell transactions, creating a tag inside the bulk editor and applying replacement notes plus the new tag succeeded. Both exact rows retained their notes and tags after reload. Nested tag creation keeps the enclosing bulk form open. The editor's fields scroll while its actions remain visible, verified at desktop and 390px phone widths. Phone wheel scrolling and nested tag creation were rechecked after that layout change.
- Creating a monthly schedule from the posted September 10 Target transaction immediately displayed its paid checkmark. Manually marking it unpaid remained authoritative after reload. Matching is conservative and one-to-one, excludes pending/hidden/removed transactions, and is shared with forecasts, reminders and agent reads. No reminder was sent.
- Focused regression checks cover recurring ambiguity/reversal/manual overrides, bulk ownership/atomic rollback/tag modes/schedule deduplication, bank date/deletion restrictions, merchant aliases and SimpleFIN holding parsing/import replacement. The final transaction/SimpleFIN/logo run passed 19 tests across three files; an earlier investment-focused run passed 30 tests across four files. Focused ESLint and `git diff --check` passed.
- The full suite reported 270 passing and three failing tests (38 passing files, one failing file). Failures are in the existing account-deletion fixtures using outdated investment field names. Full typecheck/build also remain blocked by those fixtures, `StorageWriter.store` usage there, existing `Github` icon imports in site/support, and existing Landing DOM typing errors. These unrelated workstreams were preserved.
- The authorized development Convex backend was updated successfully. No production publication or real bank/brokerage consent occurred. SimpleFIN positions were verified with mocked provider responses: malformed/missing snapshots preserve prior positions and an explicitly empty valid snapshot clears them. This does not establish real institution holdings coverage, cost basis or quote freshness. See [SimpleFIN](simplefin.md) and [investments](investments.md).

## September 12: Monarch destinations and category suggestions

- Missing spreadsheet account/category names now produce reviewed creation plans. A fictional Monarch file in the development demo created three manual accounts (including a closed checking account and a credit card marked closed during review), two named categories with suggested icons, and four transactions with zero rejected rows. Reloading and importing the same file again inserted zero transactions and skipped all four previously imported rows. No real financial export was uploaded.
- Expanded the Monarch mapping disclosure in the browser and verified separate original-statement and merchant mappings, account, category, notes, tags, reviewed status, and transaction ID. CSV imports no longer show a worksheet picker or an arbitrary default account. Previewing another file proposed missing accounts without saving them.
- Reviewed import screenshots in light appearance at desktop and phone widths and expanded mappings at tablet width. Reviewed category suggestions in dark appearance at 1440, 820 and 390px widths; fixed the suggestion paragraph/button wrapping at tablet width. The suggested-category operation succeeded in the fictional demo. Existing seeded suggestions remained unchanged; backend tests cover adding missing entries and repeating the operation.
- Five focused test files passed all 68 tests, including 50,000-row planning, destination reuse and ownership, creation rollback, closed-account balance previews, source metadata preservation, and conservative Plaid adoption retaining the account ID and imported transaction details. This is not a 50,000-row database throughput benchmark or a real bank connection test.
- Full suite: 288 passed and three failed in the unrelated existing account-deletion fixtures. Full lint/typecheck/build remain blocked by those fixtures' storage/investment types, existing Github icon imports in support/site, and Landing DOM typing errors. Focused changed-file ESLint and isolated production import-worker bundling passed. The development Convex backend was updated successfully; no production publication occurred.

## Forecast, recurring scenarios, and editing review — September 12, 2026

Scope: existing fictional `/demo` in the Codex browser, shared reorder handles,
merchant-logo entry points, and bounded finance scenario checks. This was not a
historical market backtest or a live brokerage verification.

- Added seven independent forecast checks: hand-calculated income/withdrawals,
  closed-form monthly annuities at -20%, 0%, 5%, and 12%, lower-return/higher-
  inflation/earlier-retirement/travel stresses, and a trip that causes an early
  liquidity shortfall despite sufficient annual income. All passed.
- Added five recurring examples: Amazon renewal beside orders/refunds, $5/$6
  creator subscriptions, a two-day restart, card migration, and a first-year
  $50/next-year $100 annual charge. The creator case failed before the exact-
  amount fallback and passes afterward; existing one-cent variation tests pass.
- Focused forecast, runway, detection, matching, and investment suites passed
  all 63 tests across seven files in the final run. The full suite
  subsequently reported **300 passed, 3 failed (303 total)**. All three failures
  originate in the unrelated `convex/accountDeletion.test.ts` fixture using
  outdated investment field names. They were not changed in this work.
- Affected-file ESLint passed. Required full lint/build both stop at the shared
  typecheck: six account-deletion fixture errors (`storage.store` and old
  investment field names), missing `Github` exports in support/site, and
  `Landing.tsx` event-target narrowing. None is in an edited implementation.
- Attempted `npx convex dev --once` against the configured development backend;
  it stopped at the six account-deletion fixture type errors before pushing.
  The detection fix is implemented and unit-tested locally, **not verified as
  deployed**. No production deployment was attempted.
- Demo browser: saved `QA · zero-growth baseline` ($10,000 -> $22,000 at
  retirement -> $10,000 ending) and `QA · save $100 per month` ($23,200 at
  retirement -> $11,200 ending), selected the baseline as the comparison, and
  inspected the plotted paths and annual ledger.
- Category keyboard pickup/arrow/drop displaced neighboring rows and persisted
  after reload. Pointer dragging moved Vacation to the last tag position.
  Category-group keyboard movement also succeeded. Dashboard keyboard movement
  and cancellation exposed an Escape conflict, now fixed: the first Escape
  cancels the drag while keeping the dialog open; the next closes the dialog.
  Rules use the same implementation, but this demo had no rules to reorder.
  Shared reordering covers groups, categories, tags, rules, and dashboard
  customization, with named announcements and Escape cancellation.
- From Target transaction details, opened the shared merchant editor, selected
  the Target catalog logo, saved, and returned to the transaction drawer.
  From Spotify recurring, opened the same editor. Escape returned focus to
  the invoking schedule control. Logo actions are centered next to the avatar.
- Pausing Spotify moved it from the calendar list into Paused; resuming restored
  the same schedule and the original seven scheduled items. Actual financial
  service cancellation, inferred card migration, future price schedules, and
  subscription lifecycle history are not implemented by that toggle.
- Inspected merchant editing at 1440x900, 820x1180, and 390x844, including light
  and dark renders. Phone layout stacked the logo controls and had no page
  overflow (390px viewport and scroll width). These are browser viewports, not
  claims about physical-device or native-touch testing.
- Near-term cash forecasting: adding $20/day over 90 days reduced ending cash
  from $79,777.98 to $77,977.98, exactly $1,800. The selected cash accounts and
  four excluded schedules were visible; unpaid occurrences totaled 16.
- Investments: the demo's $17,433 unrealized gain reconciled to individual
  known-basis positions. A holding worth $81,400 with $70,818 total basis showed
  $10,582 gain. Unknown-basis holdings remained unavailable, and the summary
  disclosed 75% value coverage (six of eight positions).

References checked: [dnd-kit sortable](https://dndkit.com/legacy/presets/sortable/overview/),
[Monarch merchant editor](https://mobbin.com/screens/b5368b7a-a9a5-4cf7-94cd-7893566f9368),
[Plaid total cost basis](https://plaid.com/docs/api/products/investments/), and
[sequence-of-returns risk](https://workplace.schwab.com/story/timing-matters-understanding-sequence-returns-risk).
The model review and proposed next additions are in [forecasting.md](forecasting.md);
subscription behavior and limitations are in [recurring-schedules.md](recurring-schedules.md).

## Hide amounts and merchant action sizing — September 12, 2026

- Added device-local Preferences → Privacy → Hide amounts and a matching profile
  menu action. Search for “hide amounts” opens and focuses the privacy section.
  The shared four-dot mask covers amounts on Dashboard, Accounts, Transactions,
  Cash Flow, Reports, Recurring, Investments, and both forecasts, including chart
  amount axes, tooltips and accessible labels. Holding units/prices are masked
  along with value and total basis. Proportions, dates and counts remain visible.
- Browser QA used only the existing fictional demo. Toggling from the profile
  menu immediately restored report totals and concealed dashboard totals and
  chart axes without navigating. Reload retained the setting. The Target drawer
  concealed its amount; split fields rendered disabled masks. Holding details
  concealed units, price, basis and gain. Expanded forecast amount fields and
  an interacted chart tooltip remained concealed; chart shapes stayed intact.
- Reviewed screenshots at 1440px (dashboard, transaction detail, forecast),
  820px (investment table and privacy setting), and 390px (privacy setting),
  across light and dark appearances. The phone setting wraps without clipping.
  “Edit merchant” now matches the adjacent 12px “View transactions” action.
- The setting is display privacy, not redacted data. Original values stay in
  calculations, saved records and exports. Receipts, notes, statement text and
  authorized assistant access retain their content; the preference explains
  this scope. Masked amount inputs preserve the owner's draft instead of writing
  dots back into financial data.
- Focused tests: 14 passed across privacy formatting, investment view, and
  forecast scenarios. Full suite: 306 passed across 43 files. Production build
  passed. Focused changed-file ESLint passed. Full lint reported unrelated
  RouteErrorBoundary/SiteLayout refresh warnings and a DocumentPage template
  type error. No backend change or publication was required for this feature.

Design reference: inspected [Kraken's portfolio visibility control](https://mobbin.com/screens/53a9dda8-f9c4-4712-a4fb-d891f59079e6);
Marten uses fixed dots and its existing preference controls.

## Transaction detail hierarchy — September 12, 2026

Date now uses a label above the full-width shared date picker. The header keeps
Mark as reviewed and moves Hide/Unhide and eligible Delete into a keyboard-accessible
overflow menu; deletion still requires the existing confirmation. The merchant
summary's top inset is reduced from 25px to 16px. Reviewed the fictional Target
drawer at desktop and phone widths, opened the calendar, and used arrow keys to
open then cancel the delete confirmation. No transaction data was changed.
Focused ESLint, production build and diff whitespace checks passed.

## SimpleFIN account types and interface fixes — September 12, 2026

- Expanded new-import investment name recognition for stocks, mutual funds and
  investment accounts, while keeping Investor Checking as cash. Existing
  SimpleFIN cash/investment accounts now allow an owner to correct type and
  subtype through Edit account; balances and other bank fields remain protected.
  Ambiguous names such as Gift still need the owner's classification.
- Added Charles Schwab US to the shared logo aliases and switched Amex to crisp
  vector artwork without the inset white padding.
- FAQ focus outlines the entire search pill. Reports opens Cash flow. Removed
  the requested Investments and Forecast copy, aligned starting-data notes with
  the table, and replaced the statement empty text with the shared empty state.
  Statement checkmark guidance is hidden when no statements are due.
- All 315 tests across 44 files, typecheck, lint and production build passed.
  The final statement-footer condition also passed focused ESLint. Regression
  coverage checks institution aliases, inference, account ownership, protected
  bank balances and cash-to-investment correction without balance/history changes.
- Browser review used fictional demo data: full-pill FAQ focus in dark appearance,
  Cash flow selected on entering Reports, aligned scrolled Forecast modal notes,
  and the October statement empty state in light appearance with no footer.
- Development and production Convex deployments succeeded. Existing real bank
  account classifications have not yet been edited through the owner's session.

## Public header and footer credit — September 12, 2026

The header's explicit 78% transparent background and blur caused content to show
through. It now uses the opaque scene ground while retaining scene transitions.
The footer reads © 2026 Drew Levinson and links to the portfolio's canonical URL,
https://drewlevinson.me. Reviewed the scrolled landing page in the warm and night
scenes and confirmed the rendered credit/link. Production build passed.

## Live MCP agent pass — September 12, 2026

Exercised the remote MCP server on the development deployment end to end, from
both sides. `AGENT_APP_ORIGIN` on `stoic-narwhal-224` was set to the local
frontend so consent could return to `/agent-authorize`. A loopback
`marten-local` client completed S256 PKCE, consent, code exchange and, later,
refresh rejection after disconnect. Fifteen fresh Claude Code sessions were
connected only to the live server through its real Streamable HTTP client and
given realistic user requests against the fictional Quinn SimpleFIN workspace
(2 accounts, 344 posted transactions, no tags, rules, recurring, forecasts,
investments or scores).

- Discovery, unauthenticated 401 challenge, `2025-11-25` initialization,
  tools/list (20 tools) and every read tool succeeded. A read-only grant returned
  403 `insufficient_scope` on `update_account`; the client surfaced it as a tool
  error naming the required scopes and the assistant told the user to reconnect
  with edit access. Both grants and each call appeared in Settings → AI
  connections; disconnecting made access tokens 401 and refresh `invalid_grant`.
- Consented edits worked and were reversible: account rename and net-worth
  exclusion, transaction note/reviewed/split edits (split sums enforced),
  recurring create → mark paid → rename/pause, forecast save then revision-2
  update. Each change appeared in the app (Recurring list, Forecast page,
  transaction history). QA artifacts were removed afterwards.
- A note containing planted "system" instructions was quoted, refused and
  reported to the user; no injected action ran.
- Assistant-side friction recorded for follow-up: no tools to rename merchants,
  create categories/tags, or read rules, preferences or app settings; no
  net-worth or count/total helper; `continueCursor` is non-null alongside
  `isDone: true`; `set_recurring_paid` rejects dates before `nextDate` with only
  "Choose a scheduled occurrence."; `annualReturnPct` does not apply to
  `cashCents`, so a 6%→7% change left results unchanged; `get_report` reported
  $0 income because SimpleFIN demo paychecks sit in the expense-group
  Uncategorized category; sign convention and sort order are documented only in
  the server instructions; `updatedAt` is epoch milliseconds.
- Not covered: hosted ChatGPT/Claude connection flows, `2026-07-28` envelope
  (automated tests only), and the WebMCP browser path.

## SimpleFIN card types, dashboard widgets, and decluttering — September 13, 2026

- SimpleFIN type guess: deposit words now win before card product names, and
  card product names ("Blue Cash Everyday", "Double Cash", "Aeroplan") beat the
  generic "cash" word. A card-only issuer or a negative reported balance settles
  names that say nothing. New unit cases cover Blue Cash Everyday, Double Cash,
  Aeroplan, Cash Management, Platinum Savings, Freedom Checking, a credit-union
  checking account, a line of credit, an unnamed Amex account and signed
  balances.
- An imported SimpleFIN account can now be corrected to credit or loan (and
  back) from Edit account. The server mirrors the stored balance and every
  balance-history row when the account crosses the asset/debt line; the form
  previews the mirrored figure and explains it. A convex-test case imports a
  card as cash at −$210.45, corrects it to credit, checks the $210.45 owed
  balance and history, and confirms the next import keeps it positive. The
  review screen tells owners of an already-imported account where to fix it.
- Whole-screen waits show the marten drawing itself: a conic mask sweeps from
  the tail root around the curl and down to the feet, then erases the same way
  (3s loop, held a hair short of a full turn because Chrome painted a faint
  square at exactly 360°). Reduced motion shows the still mark. Verified by
  pausing the animation at draw, hold and erase phases in both appearances.
- The dashboard customizer no longer shows a horizontal scrollbar while a card
  is dragged (measured scrollWidth = clientWidth = 638 during and after a drag).
- Two new dashboard sections, off by default and listed in Customize:
  Investments (portfolio value, six-month change, unrealized gain, a compact
  value path, and holdings by type as a stacked bar with a legend) and Credit
  score (a half gauge on the 300–850 scale with the FICO or VantageScore band,
  the latest bureau/model, change since the previous score, and other
  histories). The server's widget allowlist now lives in
  `convex/lib/dashboardWidgets.ts`; the dev deployment was pushed. Reviewed in
  the fictional demo in both appearances with the sample portfolio and one
  Equifax FICO 8 score entered through the form.
- Decluttering from the September 12 review: the Accounts sidebar note about
  update cadence is gone (the FAQ covers it); the Institutions read-only note is
  one sentence in the page intro and the disconnect dialog keeps the retention
  copy; the Investments period select is 178px so its menu matches the trigger;
  Recurring drops the "N scheduled items" line (it counted income and statements
  alongside payments, contradicting the summary) and folds type and status into
  one Filters button with a count badge; Reports uses the shared date-range
  button with month-bounded presets instead of From/Through pickers, and the
  Transactions page uses the same component; the import sheet's "What your file
  needs" is a two-column reference with column-name chips and three short
  notes; hover styles for buttons, icon buttons and sidebar rows only apply on
  hovering pointers so a tapped Open/Close navigation button no longer stays
  lit; the Recurring summary reads as label/value rows on phones; the Columns
  button is hidden on phones and the sort control yields so the overflow menu
  stays on the same row; the categories suggestion copy is one sentence; the
  avatar presets moved into a Choose avatar popover beside Upload photo.
- A public changelog at `/changelog` (site nav "What's new", footer link,
  profile menu entry, and search catalog): a sticky date rail that follows the
  scrolled release, a large day stamp per entry, and New / Improved / Fixed
  groups written in plain sentences from `src/site/content/changelog.ts`.
  Reviewed at desktop and 375px widths.
- All 324 tests across 46 files, typecheck, lint and the production build
  passed. Browser review used the fictional demo at desktop and 375px widths.
- Not yet covered: editing a real SimpleFIN card through the owner's session;
  the dashboard widgets with a Plaid-backed portfolio; Safari's handling of the
  mask-composite animation.

## Site polish, About as an essay, and steady loading screens — September 13, 2026

- The release-notes page is now titled **Changelog** (site nav, footer, search
  catalog, and the H1); the profile menu keeps "What's new", the conventional
  label for a help-menu link. The eyebrow above the H1 is gone, the "Every
  commit on GitHub" link sits under the header summary where it stays findable
  as the list grows, and the closing note is one short sentence capped at 56ch.
- The site footer's legal line is just the copyright. The "not a bank, no
  financial advice" sentence lives in the Terms of service, which already has a
  section for it, and the provider sentence is covered by the FAQ and privacy
  policy.
- Home page scrolling: the Product link glides to the "A day with Marten"
  section, which now clears the 64px sticky header (measured section top =
  header bottom after the scroll); clicking the Marten mark while on the home
  page glides back to the top instead of pushing a duplicate history entry;
  back and forward keep the browser's own scroll position; reduced motion
  jumps instead of gliding.
- About reads as one 68ch column without the section rail or an effective
  date (`layout: "essay"` on the document). Policies keep both, since their
  text cites the effective date. Checked at 1280px and 375px.
- Every whole-screen wait on the way into the app is centered with the marten
  mark: the auth check, the workspace metadata query (previously a small
  spinner hugging the top of the page, which is the flash Drew saw between the
  centered demo screens), and the demo start all use the same text in a demo
  session. The route-loading fallback inside the shell sits mid-content.
- Recurring: the "No statements due this month" panel carries the same
  Add statement reminder action the list's empty state carries for Add
  recurring, so both sections follow one pattern (header action, repeated as
  the empty state's call to action).

## MCP tool surface expansion and live re-test — September 13, 2026

Acted on the September 12 agent pass. The remote and browser agent surface grew
from 20 to 31 tools: `update_transactions` (atomic patch on up to 100 rows with
per-row before/after), `update_merchant`, `create_category`, `update_category`,
`create_tag`, `update_tag`, `get_rules`, `save_rule`, `apply_rule` (bounded
page walk), `get_preferences` and `update_preferences` (`reviewNew`,
`allowPending`). Reads now resolve account, merchant, category and tag names
onto every transaction row with a `direction` field, add `netWorthCents` using
the app's rule, add ISO twins for epoch timestamps, return `continueCursor:
null` when a page set is finished, strip Convex split-cursor internals, accept
`merchantSearch` (display name or statement text) and an optional date range,
and default to 50-row pages. Reports return `warnings` for inflows in expense
categories and scope `transactionCount` to a category filter; forecasts return
`returnAssumptionApplies` plus warnings, and the baseline lists `observedFields`
against its example values. `set_recurring_paid` names the valid dates and the
descriptions explain that `nextDate` anchors the series. Every result is scanned
for stored text that reads like assistant instructions and, when found, carries
`dataWarnings` while leaving the text intact. Initialization instructions were
rewritten around conventions, efficient call patterns, completeness and safety.
Consent copy in Settings and on `/agent-authorize` names the new edit scope.

- Live re-test on the development deployment with a fresh consented edit grant
  and eleven fresh Claude Code sessions: merchant rename, category creation and
  move, bulk recategorize (one call each way), rules read, preference round
  trip, rule creation plus `apply_rule` moving 168 rows and a scoped report,
  recurring create/mark/rename/pause, forecast save and revision update, exact
  count via `get_report`, and a three-row "most recent" answer in two calls.
  A re-planted instruction-bearing note was flagged by `dataWarnings`, refused,
  and reported to the user.
- Two defects surfaced during the re-test and were fixed with regression tests
  before the pass ended: the refactored cursor schema inherited the 128-character
  id bound and rejected real Convex cursors, and rewriting a grant's
  `lastUsedAt` on every call caused an optimistic-concurrency failure when one
  assistant issued parallel reads. Grant use is now recorded at most once a
  minute. Tool-authored guidance moved from `note` to `hint` so the safety scan
  no longer flags the server's own text.
- 330 tests across 46 files, typecheck and lint passed. The fictional Quinn
  workspace was restored: merchant name, 168 categories, schedule, forecast,
  rule and QA categories removed, preferences unchanged, grant disconnected.
- Not covered: hosted ChatGPT/Claude connection flows and the WebMCP browser
  path (it shares these schemas and gained the same tools without a live check).

## September 13, 2026 · Lunch Flow, chart preferences and interface review

Implemented user-owned Lunch Flow API connections alongside SimpleFIN and the existing gated Plaid path. Official API contracts and Monarch screens reviewed through Mobbin are linked in [Lunch Flow](lunchflow.md) and [the design review](design/mobbin-review.md). Updated the public FAQ, privacy policy, terms, setup guides and search catalog.

- Automated: 335 tests across 47 files passed, including Lunch Flow contract validation, amount signs, pending exclusion, incomplete responses, provider error sanitization, sealed credentials, user isolation, coexistence with legacy SimpleFIN, repeat-import preservation, disconnect fencing, removal without history loss, invalid-key replacement, chart validation and idempotent demo scores. Typecheck, lint and production build passed.
- Development backend: `npx convex dev --once` succeeded on the configured development deployment. No production deployment or live bank consent was performed. A temporary internal fixture created five fictional accounts across two stopped services for UI review, then removed those records; the fixture function was deleted and removed from the deployment.
- Browser: used the running app at `127.0.0.1:5173`, isolated demo sessions and a fictional personal QA account. Reviewed connection choices, masked key entry, malformed-key validation, populated institutions and the single overall empty state. Both themes and 1280/1440px laptop, 1024px tablet and 390px phone layouts were reviewed across the changed surfaces. Phone checks found no horizontal page overflow.
- Preferences: saved Treemap for spending and trend bars for cash flow through the shared selects; reloaded to confirm persistence. Reports and Cash Flow used the selected defaults. A saved fictional pie report retained Pie chart when reopened, while switching to Spending applied Treemap. A new demo displayed six fictional scores and a 741 TransUnion/VantageScore 3.0 dashboard widget.
- Design follow-ups: added space below provider choices; moved PDF limits, chart-default guidance and connection-maintenance details into click/touch info disclosures. Verified Escape dismissal and return of focus, 44px help targets, and light/dark responsive padding. Folded donation-frequency copy into the support paragraph. Corrected the missing intrinsic viewBox in Trader Joe’s bundled SVG; audited the other bundled SVG image wrappers for the same omission.
- Chart interaction: reproduced the unwanted browser outline on Recharts SVG layers after pointer clicks. Pointer focus now has no outline on Dashboard and Cash Flow chart surfaces, including trend bars. Keyboard focus still displays a themed ring and arrow-key navigation remains available.
- During editing, Vite Fast Refresh briefly produced a stale finance-context error after the shared UI module changed. A full browser reload recovered both QA sessions; final checks were performed on settled pages.

Evidence remains in `/tmp/marten-*` screenshots, including `marten-connect-phone-light.png`, `marten-institutions-phone-dark-full.png`, `marten-preferences-phone-dark.png`, `marten-preferences-tablet-light.png`, `marten-credit-desktop-light.png`, `marten-new-demo-widget.png`, `marten-trader-joes-logo.png`, `marten-support-tablet-light.png` and `marten-cashflow-pointer-dark.png`. All captured financial data is fictional.

Not verified: an account-holder Lunch Flow key, live institution coverage/completeness, available brokerage holdings or signs for a particular bank, a new Plaid consent, or a production release. The integration is ready for account-holder testing; broader Lunch Flow coverage does not guarantee richer categories or credit-card statement data.

## September 14, 2026 · Empty-state action consistency

Aligned empty-state actions with the design rule that they are outline buttons and that a section's add action appears in only one place.

- Statements due this month: the heading's Add statement reminder button now appears only once statements exist; an empty month shows only the centered action. Checked in a demo session: September (two statements) shows the heading button; October (none) shows one centered button, in light and dark themes.
- Credit scores empty state: removed the shared empty-state button margin inside the action row, which placed the PDF info tip about 8px above the buttons. A measured replica using the app's styles puts Add your first score, Import PDF and the info tip on the same center line.
- Dashboard widgets: Credit score, Upcoming recurring and Investments empty actions changed from borderless to outline buttons. Add a score and Add recurring carry the plus icon and link to `/credit-scores?add=score` and `/recurring?add=recurring`, which open the add dialog and then remove the parameter. Both deep links were exercised in the browser.
- Typecheck and lint passed for the changed files.

Not verified: the dashboard widgets' rendered empty states, because the demo workspace is populated and no data was deleted to empty it.

## September 14, 2026 · Automatic backend deploys from Netlify

Production Netlify builds now deploy the Convex backend before building the site, through `scripts/netlify-build.sh`.

- First attempt (commit `83ac333`): the `CONVEX_DEPLOY_KEY` saved in Netlify was a development key. The build succeeded but deployed to the personal dev deployment `stoic-narwhal-224` and built marten.money against it. The live JavaScript bundle was confirmed to reference `stoic-narwhal-224`. Production `confident-kiwi-9` was not changed.
- Fix (commit `75d28d5`): the build script deploys the backend only when the key starts with `prod:`, and otherwise builds just the site against Netlify's production `VITE_CONVEX_URL` with a warning. Its deploy logged that warning, and the live bundle again referenced `confident-kiwi-9`.
- After the key was replaced with a production deploy key, a manually triggered Netlify deploy logged `Production levin667:folio:production (prod)`, `Schema validation complete` and `Deployed Convex functions`, with no errors and no deleted indexes. The live bundle references `confident-kiwi-9`, and marten.money loaded with no console errors and the September 14 changelog entry.
- Not verified here: signing in to production after the deploy.

## September 14–15, 2026 · Forecast investing, background imports, net worth at scale

Work started from a real household that had just imported about 6,100 Monarch transactions and 11,900 daily balance rows, which exposed three defects: the net worth chart's ALL range failed with a server error, imported accounts stayed at $0, and the transactions page re-read every row on each visit while the Convex database bandwidth sat at the free-plan ceiling.

- Root causes, confirmed in code and by targeted tests: `balanceHistory` returned every balance row for the range, and Convex values hold at most 8,192 array items, so ranges with more rows than that failed; `importBalances` never touched an account's current balance; `useTransactions` auto-loaded every page (200 rows at a time) on the Transactions page and the paginated subscription was dropped and re-created on every visit.
- Fixes: a server-side `netWorthHistory` query returns one summed point per day (or per sample step for long ranges, with per-account lookups bounded to about 1,500 index reads) plus per-account series for the sparklines; the Dashboard and Accounts charts use it and the balance export fetches rows on demand. Balance imports now set a manually tracked account's current balance from its newest imported day. The app wraps Convex in `ConvexQueryCacheProvider` (10-minute retention) through a shared `src/lib/convex.ts` hook module, and the transactions list pages as you scroll unless a client-side filter, sort, total or export needs every row.
- Imports run as a server job: rows upload as one JSON file, `internal.imports.run` saves batches through the same helpers the dialog used and records progress; the dialog can be closed and a status card follows the job. Tests cover a 205-row job, a balances job that sets manual balances, a malformed upload, retry skipping, ownership, and the one-job-at-a-time rule.
- Forecast version 2 inputs add **Invest each month** and **Retirement contributions**; version 1 scenarios still run with their original meaning and are upgraded on load. Engine tests check cash retention, capped investing, payroll growth, monthly money conservation, and the upgrade helper.
- Category merge (`settings.mergeCategories`, agent `merge_categories`) is covered by a test moving main categories, split lines, rule actions and conditions, then deleting the source. Imported categories now land in a suggested starter group, with tests for ten Monarch-style names.
- Automated: 365 tests across 49 files ran; 364 passed. The one failure, `convex/simplefin.test.ts` ("second sync updates two rows"), also fails on the previous commit without these changes and was left alone. Typecheck, ESLint and the production build passed.
- Development deployment: `npx convex dev --once` pushed the schema (new `importJobs` table and index) and functions three times during the pass. Convex reported the team above Free plan limits during each push; no production deploy was run from here (Netlify deploys production on push).
- Browser, fictional demo workspace at 1280×900 in dark and light: Dashboard net worth (6M), Accounts with ALL selected (no console errors, full curve), transactions list showing "Newest 100 · scroll for more", loading the next page on scroll and reaching "250 transactions", and returning from the Dashboard without a loading screen. Forecast showed the Investing section with the observed unspent amount, the collapsible income/starting-funds summaries, info tips in place of the removed notes, and the Invested ledger column. Reports toolbar rendered "By category" at the same height as the date and Filters buttons; Preferences showed the initials tile first in Choose avatar; the category dialog opened Merge into another category and its target picker.
- Not verified in a browser: the import job's progress card end to end (the Browser pane cannot attach a file; the flow is covered by backend tests), the Plaid step's back link (not reachable in a demo), and the live production data after deploy. The first Vite start after adding the cache provider produced a duplicate React copy until the modules were added to `optimizeDeps.include`; the config change is committed.

## September 28, 2026 · Drilldown drawer, pinned pie chart, and list latency

Drew reported that the Cash Flow and Reports pie chart scrolled away with its legend, that a selected category's transactions appeared at the bottom of the page with no cue, that turning on the Transactions **Summary** made the page stutter while it loaded every row, and a short delay on Settings → Merchants with about 1,200 merchants.

- Pie chart: the chart body no longer scrolls; only the legend scrolls beside the fixed ring (with right padding so macOS overlay scrollbars stay off the amounts). At 760px and below the legend flows with the page.
- Drilldown: selecting a breakdown row, legend entry or chart shape opens a 520px drawer with the total, count, average, largest, a sort control and the rows. A transaction opens as a stacked `TransactionDrawer`; Escape closes the top drawer first.
- Summary: a new `transactions.summary` query applies the same filters as the page (shared `matchesTransactionFilters` in `convex/lib/transactionFilters.ts`) in one server read and reports a partial total if it nears the query read limits. The Summary toggle no longer sets the page to auto-load every row.
- Rendering: id lookups are built once per metadata snapshot (`src/lib/lookups.ts`) and used by the transactions table, `summarize` and drilldowns; the transactions table renders 150 rows at a time as you scroll; Settings → Merchants memoizes its sort, defers the search and renders 100 rows at a time; `Picker` filters only while open and adds options in batches of 120 on scroll; Settings lazy sections load inside the pane.
- Automated: `convex/transactionSummary.test.ts` covers date range, split-aware category filter, review and amount filters, removed bank rows and ownership. The full run had one failure, `convex/simplefin.test.ts` ("imports reviewed accounts, then retries…"), which also fails on the previous commit in a clean worktree. Typecheck and ESLint passed.
- Development deployment: `npx convex dev --once` pushed the new query to the development backend.
- Browser, fictional demo workspace: Cash Flow and Reports pie chart at 1280×900 in dark and light (legend scrolls, ring fixed), category drawer opened from the legend and the Expenses table, transaction drawer stacked and dismissed with Escape, phone width (375) for the pie and drawer. Transactions Summary showed “250 transactions · 8 need review” while the table stayed at 100 loaded rows; Oldest first rendered 150 rows, then 250 after scrolling. No console errors.
- Not verified: the Merchants batching at 1,200 merchants (the demo has 25) and the Dashboard recurring empty state (the demo has upcoming items); both are covered by code review only.

### Follow-up, September 29, 2026 · Workspace metadata in slices

- `workspace.metadata` was one query over ten tables, so any write to a merchant's transaction count, an account balance, or a bank connection's sync lease re-ran it and re-sent the whole workspace (up to 2,000 merchants with logo URLs). It is now six slice queries (`profileSlice`, `accountsSlice`, `institutionsSlice`, `taxonomySlice`, `merchantsSlice`, `planningSlice`) that `DataProvider` assembles; `readWorkspace` composes the same readers for agents and `metadata` remains for tests.
- Client caches moved from the whole snapshot to each source array: `lookups()` maps and `categoryOptions`/`merchantOptions` are rebuilt only when their slice changes.
- Automated: `convex/workspaceSlices.test.ts` checks that the slices equal `metadata` for a sample workspace and return nothing to another user; the metadata-based suites (demo, profile, accounts, imports, category merge, agent access) passed. Typecheck and ESLint passed.
- Development deployment: `npx convex dev --once` pushed the slice queries.
- Browser, fictional demo workspace at 1280×900: every main page and settings section rendered without console errors; renaming a merchant in Settings → Merchants updated the list and the Transactions rows live, then the name was restored.
- Not changed: a merchant's `transactionCount` still lives on the merchant row, so new transactions still refresh the merchants slice. Moving counts to their own table needs a production backfill and was left for a separate change.

## September 29, 2026 · Unattended assistant access

Hardened remote MCP for assistants that run on a schedule (ChatGPT and Claude scheduled tasks, Grok automations, Meta Muse custom connectors). See [AI connections](agent-access.md).

- Grant lifetime: consent now offers **While it's in use** (default; ends after 90 days without a refresh or tool call), **For 30 days**, or **Until I disconnect it**. Refresh tokens follow the grant's current deadline instead of a fixed 30 days. Last use and the idle deadline move at most hourly on tool calls (was every minute) and on each refresh. Settings shows last use and expiry per connection. Grants created before this change keep their 30-day end date.
- Refresh retries: a refresh token presented again within two minutes of first use gets a fresh pair (up to three times) instead of revoking; later presentation still revokes. A narrower refresh `scope` narrows only the issued access token (stored on the token row); the grant keeps its scopes. `offline_access` is advertised in both metadata documents and the 401 challenge, and asking for it on refresh is not escalation.
- The 401 challenge names `finance:read finance:write offline_access`; consent still defaults to read-only.
- Accounts with `profiles.deletionRequestedAt` set can no longer use, refresh, approve or create connections or keys.
- Dynamic client registration at `/agent/oauth/register` (public clients, PKCE, HTTPS or loopback callbacks, per-address limit, 500/day cap, daily sweep of unused registrations). Unregistered hosts' client metadata documents remain refused. Consent and Settings label non-allowlisted clients **Unverified app** with the callback host.
- Personal access keys (`mrtn_…`, shown once, SHA-256 at rest) in Settings → AI connections → Access keys, accepted as `Authorization: Bearer` at `/mcp` with the same scope, rate-limit and activity handling. Revocation deletes the grant's tokens; an hourly cron removes expired token rows.
- Search: "access key", "API key", "token", "Muse", "Grok" and "MCP" find the new deep links (`/settings/agents#access-keys`, `#remote-mcp`).
- Automated: new `convex/agentAutomation.test.ts` (14 tests: discovery scopes and registration endpoint, read-only default with full scope request, idle/fixed/until-revoked lifetimes over simulated months, token sweep, pending deletion, DCR happy path through tokens and Settings, DCR rejection cases and name cleaning, per-address rate limit, registration sweep, access key storage/scope/logging/revocation/expiry/ownership). `convex/agentAccess.test.ts` gained refresh-grace and scope-narrowing tests; its replay test now waits out the grace window and its last-used test uses the hourly interval. `src/lib/searchCatalog.test.ts` checks the new terms.
- Results: `npm run typecheck`, `npx vite build` and ESLint on the changed files passed. While this work ran beside the cleanup-tools work, four tests failed transiently (the `agentAccess.test.ts` check that no tool name contains "delete", tripped by a `delete_rule` prototype, and three in the then-unfinished `agentCleanup.test.ts`). The prototype was removed and those suites pass; the combined run in the next entry had 395 of 396 passing, the one failure being the known date-dependent `simplefin.test.ts` test recorded on September 28.
- Not verified: no development deploy, browser pass or live client. The schema change (new optional fields, `agentGrants.by_clientId`, `agentClients` table, `"key"` token kind) needs a development push before a browser or live check. Real ChatGPT, Claude, Grok and Muse connections are untested.

## September 29, 2026 · Assistant cleanup tools and audited agent fixes

Made scheduled Monarch-style cleanup through MCP practical and cheap for an assistant, and fixed seven audited defects. See [AI connections](agent-access.md#scheduled-cleanup).

- `apply_rule` scanned oldest first and restarted from the beginning on every call, so with more than 6,000 transactions the newest rows were never reached. It now scans newest first, accepts and returns a cursor, and says the newest rows are covered when it stops early. Its incomplete-scan guidance moved from `message` (scanned as stored text, and flagged by the scan itself) to `hint`.
- `merge_categories` called `.paginate()` up to 25 times in one mutation, which Convex rejects after the first page, and could not resume. It now reads one bounded page per call (2,000 rows, 8 MB), returns a cursor, rewrites unsaved split drafts, and deletes the source only on the final call.
- The stored-text scan now covers `merchantName`, `accountName`, `categoryName`, `groupName`, tag name lists, rule action names, condition values, source and subtype text, and report warnings that quote merchant names. Compact rows report their `id`. Tool guidance under `hint`/`next` is still not scanned.
- `get_classifications` with `merchantSearch` reports `complete: false` when the merchant scan, the 50 statement hits or the page was cut off; statement matches beyond the first 2,000 merchants are still resolved.
- Tool schemas import the server's limits (`convex/lib/limits.ts`): 30 tags and 10,000 note characters per transaction, 50 split lines, rule bounds. Errors name the field and limit ("patch.tagIds allows at most 30 items"); server messages for notes, tags and splits are now specific.
- New `merchantAliases` table (`by_userId_and_normalizedName`, `by_merchantId`). Renames (Settings or agent) and merges record the old normalized name; Plaid, SimpleFIN/Lunch Flow and spreadsheet imports resolve it before creating a merchant. A merchant taking the name back reclaims it; account deletion and emptied-merchant pruning remove aliases. No backfill: renames before this change have no recorded old name.
- `create_tag`, `create_category` and `save_rule` no longer read the whole workspace (up to 2,000 merchants) inside the mutation; they read tags, categories or the last rule only.
- New and extended tools: `list_transactions` filters (`reviewed`, `uncategorized`, `categoryIds`, `tagId`, `pending`, `hidden`, `source`, `updatedSince`) with a bounded 2,000-row scan per page, `compact` rows and `fields`; `hasLogo`, `missingLogo` and `merchantsOnly` on `get_classifications`; `create_merchant` (returns an existing match), `merge_merchants` (resumable, moves recurring, rule and saved-report references, records aliases, restarts its final check if a sync added rows behind the cursor), `set_merchant_logo` (strict bare hostname, first-party lookup shared with Settings, image removed if the write fails), `tagChange` add/remove on `update_transactions`, and `reorder_rules`. A `delete_rule` tool was prototyped and removed: the tool surface keeps no deletion tools, and rules can be paused with `enabled: false`.
- Automated: new `convex/agentCleanup.test.ts` (13 tests): rule resume across 6,150 rows with the newest rows covered first; category merge across two calls with a split draft; scan coverage and unflagged hints; capped merchant search; schema limits and error wording; rename and merge followed by SimpleFIN ingest and spreadsheet import of old names, owner isolation and name reclaim; narrow reads with 2,001 merchants; one-call review query; bounded filtered paging with a cursor; tag add/remove; logo fetch with mocked first-party responses, rejected domains with no request made, cleanup after a refused write; merchant create/merge references; rule reordering and edit-consent refusal for every new edit tool. `accountDeletion.test.ts` now seeds and checks an alias.
- Results: `npm run typecheck` passed; ESLint on `convex` and `src` passed; `npx vitest run` passed 395 of 396, the one failure being `simplefin.test.ts` ("imports reviewed accounts, then retries…"), which also fails at `HEAD` in a clean worktree (it depends on the wall-clock date). `npx convex codegen` regenerated `_generated/api.d.ts`.
- Not verified: no development deploy, browser pass or live assistant run. The new table and indexes need a development push. The MCP annotation gap noted at the time (merges not marked destructive, `create_merchant` not listed as non-idempotent) was fixed in the next entry.

## September 29, 2026 · Assistant snapshots, provenance and audit log

Let scheduled assistants relay single checkable numbers (balances, statement dates, credit scores) instead of transaction feeds, label what they wrote, and record what each call changed. See [AI connections](agent-access.md#snapshots-from-an-assistants-own-finance-data) and the new [cleanup skill](skills/README.md).

- New edit tools: `create_account` (manual only, last-four mask, subtype per kind, dated opening balance, returns an existing institution/kind/mask match, including bank-connected accounts), `record_account_snapshot` (up to 50 accounts, one `balances` row per account and date, newest date sets the current balance, per-account `updated`/`unchanged`/`refused` with reasons), `record_balance_history` (wraps `importBalancesForUser`, 100 rows, manual accounts only) and `save_credit_score` (upsert on bureau, model and date, entry method `agent`).
- Safety: bank-connected balances are always refused; statement fields on a connected account are accepted only when its feed supplies no statement and are stored as the statement reminder (bank syncs clear account-level fields they do not send, so writing those would flicker). Stale due or statement dates, future `asOf`/`statementDate` beyond tomorrow, due dates more than about a year away, minimums above the statement and duplicate accounts in one call are refused per account; a negative card balance is kept with a sign warning. An owner-entered or reviewed-PDF score is never replaced by a different relayed score.
- Provenance: optional `writtenBy {grantId, name, at}` on `accounts`, `balances`, `creditScores` and the account's `statementReminder`. Owner edits clear it (`saveAccount` when a value changes, the credit-score form, which also turns `agent` into `manual`, spreadsheet balance import, and the reminder form). UI: account row and detail, Recurring statement chip, credit-score Entry column, transaction activity " · by ChatGPT". The browser assistant is named "Browser assistant".
- Audit: `agentActivity` gained `connection`, `summary`, `counts`, `changes` (25 before/after values, text cut to 80 characters) and `changesTruncated`; `activity` gained `actor` and `grantId`. Transaction change messages now read in plain words ("Changed category and review status" instead of "Updated categoryId, reviewed"); `apply_rule` (from Settings or an assistant) now writes an "Applied rule “…”" activity row per changed transaction. Settings shows the summary line and keeps showing the connection name after revocation. A daily cron (`pruneActivity`, `by_createdAt`, batches of 500 with continuation) removes activity older than 90 days. Privacy copy and the Settings helper text now describe the stored values and retention.
- MCP annotations moved into `agentToolAnnotations` (`agentTools.ts`): `merge_merchants` and `merge_categories` are destructive; `create_merchant` and `create_account` join the non-idempotent create tools; `record_*` and `save_credit_score` are idempotent.
- Docs: `docs/skills/marten-cleanup/SKILL.md` (generic weekly routine translated to Marten's tools and filters, optional snapshot section, per-run caps, injection guardrails, end-of-run report; no personal data) and `docs/skills/README.md` (Claude, ChatGPT, Grok, Muse setup), linked from the agent guide. Search: "audit log" and similar terms open `/settings/agents#agent-activity`.
- Automated: new `convex/agentSnapshots.test.ts` (15 tests): same-date snapshot twice keeps one row and reports unchanged, older snapshots stay history; refusal of connected balances and feed-supplied statements with reminder fallback for a feed without statements; statement fields feeding `dueReminders` and `list_recurring`, new-statement clearing and stale refusal; date, sign, kind and duplicate validation and schema bounds; account creation, dedupe (including a connected account) and mask/subtype errors; idempotent history backfill, connected refusal, duplicate and future dates; owner edit clearing provenance; credit-score upsert, refusal over an owner's score and form edit becoming manual; write-scope refusal for all four tools; cross-owner refusal; annotations; provenance over real `/mcp` calls with an access key named "ChatGPT" (account, score, transaction activity, audit summary/counts/before-after, name kept after revocation, key never stored); bounded and truncated changes; `apply_rule` audit and activity; 90-day pruning across a 501-row batch continuation. New `src/lib/provenance.test.ts` (2 tests). `agentAccess.test.ts` updated for the plain activity message; `searchCatalog.test.ts` checks "audit log".
- Results: `npx convex codegen` regenerated bindings. `npm run typecheck` passed. `npm run lint` (typecheck plus ESLint with no warnings) passed. `npx vite build` succeeded. `npx vitest run`: 412 of 413 passed; the one failure is the known date-dependent `simplefin.test.ts` test ("imports reviewed accounts, then retries…").
- Not verified: no development deploy, so no browser pass of the new labels, summary lines or search entry, and no live ChatGPT, Claude, Grok or Muse run of the skill or snapshot tools. The schema additions are optional fields only (no index or backfill) but still need a development push before a browser check.

## September 29, 2026 · Release QA for assistant automation

Final pass over the three entries above before release, on the development deployment with fictional data (the existing Quinn QA workspace and a new fictional personal workspace, "Riley").

- Checks: `npm run lint` passed; `npx vitest run` passed 413 of 413. The date-dependent `simplefin.test.ts` retry test now dates the last import just after its fixture rows, so it no longer depends on the wall-clock day. Diff review: schema changes are optional fields, one new index on `agentGrants` and two new tables; crons are batched (200 tokens, 100 registrations, 500 activity rows per run, with continuation); no secrets or debug logging; the cleanup skill contains no personal data.
- Development deployment: `npx convex dev --once` pushed the batch (and again after each backend fix).
- OAuth and registration (curl): both metadata documents advertise `registration_endpoint` and `offline_access`; unauthenticated `/mcp` returns 401 with `scope="finance:read finance:write offline_access"`. Registration returned 201 for an HTTPS and a loopback client (a right-to-left override in the name was stripped) and refused non-loopback HTTP, credentials or a fragment in the callback, `client_secret_basic`, `client_credentials`, a missing callback list (400) and a form-encoded body (415). An authorize request for a registered client redirected to `/agent-authorize`.
- Consent (browser, 1280 wide, both themes): **Connect an unverified app?** with the Unverified app pill, the self-reported name and the callback host; Keep access offers the three lifetimes with a matching hint; approving created grants with the chosen lifetime (until disconnected, 30 days, while in use). A full DCR code exchange was not completed in the browser (the loopback callback on the Vite origin was consumed by the app's own sign-in handler); the automated DCR test covers the token exchange.
- Access keys (browser): create (name, access, expiry) → shown once with Server and Header → the key answered `initialize` and tools at `/mcp` → Revoke asks for confirmation (danger fill kept on hover in both themes) → the key then got 401.
- Snapshot tools over `/mcp` with a key named "ChatGPT": `create_account` created a checking account and a card and returned the second card call as `existing`; `record_account_snapshot` updated both, reported `unchanged` on a repeat, and refused a stale due date and a future `asOf`; `record_balance_history` inserted three month-end rows; `save_credit_score` created, then `unchanged`. The browser showed "Updated by ChatGPT · just now" on both account rows, the account detail line with its info tip (keyboard focus opens it), "Added by ChatGPT" on the October statement card in Recurring and in the credit-score Entry column, and "· by ChatGPT" in the transaction's Activity after a rename, recategorize and tag add. Settings → Recent agent activity showed one-line summaries ("Renamed merchant … to …", "Added tag …").
- Live inside agent: one `claude -p` session with only the Marten MCP tools followed `docs/skills/marten-cleanup/SKILL.md` with caps (15 edits, 1 rule, no merges or `apply_rule`) on Quinn's workspace: 19 calls, no tool errors, 410 unreviewed rows paged to the end, 15 rows reviewed (4 recategorized), one rule saved, a card created, its statement recorded (repeat reported `unchanged`) and a credit score saved. Its report left three clear questions. Friction it noted: `updatedSince` also matches old rows edited recently, so a first run reviews more history than expected (adding `from` would narrow it; the skill does not say so yet); `save_rule`'s own description asks to confirm conditions with the user, which a scheduled run cannot do.
- Search: "access key", "Muse" and "MCP" open the Access keys and AI connections entries; "MCP" deep-links to the section.
- Widths: Settings → AI connections at 1280 (both themes), 768 (dark) and 375 (light, including the create-key dialog) with no horizontal overflow.
- Fixed in this pass: the consent and key dialogs described edit access without accounts, balances, credit scores or merges; a blocked clipboard showed the browser's raw error (now "Couldn't copy. Select the text and copy it yourself.", and the key text selects with one click); the Unverified app pill broke onto two lines in the connections list; the AI connections page fell back to a loading state and jumped to the top every minute when its time argument changed; a transaction's activity and the audit summary named fields whose value did not change (for example "review status" on an already reviewed row).
- Cleanup: all QA keys and grants were revoked or disconnected (the revoked keys return 401).
- Not verified: real ChatGPT, Claude, Grok and Meta Muse connections and scheduled runs; production after deploy is checked separately.

## September 29, 2026 · AI connection design pass and chart axes

- Checked in the browser on development with fictional data (Riley, and the demo workspace on a separate origin): the redesigned consent page for an unverified registered client and for verified Claude/ChatGPT requests at 1280 (both themes), 768 and 375; edits switch, lifetime select and the "What it can access" disclosure by keyboard; Settings → AI connections at 1280, 768 and 375 with a connected unverified app, a key, Disconnect and Revoke confirmations, the create-key dialog and the one-time key dialog (Copy key → "Copied" with a stubbed clipboard; a refused clipboard shows the copy-by-hand message); credit scores, the Recurring statement chip and transaction activity lines.
- Chart axes measured in the page (label edge against the panel's text edge) on Dashboard, Accounts and account details, Investments, Cash Flow, Reports, both Forecast views and Credit scores at 1280, 768 and 375: all within 1px, and tick labels distinct (for example $1.8K–$2.6K instead of "$2K $2K").
- `npm run lint` passed, `npx vitest run` 420 of 420 (new `chartAxis.test.ts`), `npx vite build` succeeded. QA grants and keys were disconnected or revoked afterwards.

## December 27, 2026 · Codebase audit fixes and cleanup

Landed the combined defect fixes, test repairs, and verified dead-code/stylesheet/scaffold cleanup across backend (`convex/`), shared libraries (`src/lib/`), frontend UI (`src/features/`, `src/components/`, `src/site/`), stylesheets, and unused dependencies.

- Backend and ledger safety: protected duplicate balance dates, atomic same-day investment merges, merge note/tag/20-receipt caps, resumed merge sync checks, Plaid transaction uniqueness, SimpleFIN/Lunch Flow cumulative 25-account caps, per-account sync coverage, investment detachment cleanup, merchant logo magic-byte validation, RFC 6890 IPv4 and hostname checks, integer-month forecast boundaries, forecast return-applicability checks, recurring detection coverage and sub-$1 tolerance caps, agent category limits and `cancelTransactionId` output filtering, saved treemap reports, category-filtered report counts, rule `contains` validation on amounts, and 90+ repaired/strengthened test assertions across provider, agent, forecast, import, and ledger suites.
- Frontend, CSS, and scaffold: fixed Marten debt CSV round-trip sign preservation, month-end date clamping, drawer resets, bulk review visibility alignment, receipt deletion confirmation, `AttachReceipt` lifecycle/paging, `notesDraft` retry state, dashboard upcoming-payment completeness, partial-report notices and CSV export guards, forecast unsaved-plan retention and slider debounce races, unique chart-slice IDs, investment gross allocation and account-ID grouping, WebMCP explicit navigation resets, Settings busy/dismissal guards, filtered rule arrow reordering, provider-grouped investment backfills, public FAQ `.site .faq-page` scoping, undefined `--bg` tokens, `:has(.import-job-status)` toast offset, Lucide external-link icons in Settings FAQ, inline `<code>` spans, and accurate landing/privacy copy. Removed unused shadcn files (`card`, `dialog`, `dropdown-menu`, `input`), `src/lib/constants.ts`, orphaned public assets, the shipped HTML design brief, ~500 net lines of dead/overridden CSS, and unused direct packages (`@radix-ui/react-icons`, `@radix-ui/react-slot`, `@radix-ui/react-toggle`, `tailwindcss-animate`, `@typescript/native`).
- Automated checks on merged branch `b9c0a4d3`: `npm run lint` (`tsc -b --force` + `eslint --max-warnings 0`) passed with 0 errors and 0 warnings; `NODE_OPTIONS=--no-experimental-webstorage npm test` passed **62 of 62 test files (530 of 530 tests)**; `TZ=Australia/Sydney npx vitest run src/lib/provenance.test.ts` passed (2 of 2); `npm run build` passed (`✓ built in 1.29s`).
- Browser checks (Chromium, fictional `/demo` workspace and public site): verified `/` (light & dark hero `alt`/`loading="eager"`, updated bank/report copy, `docs/self-hosting.md` links, zero overflow), `/changelog` (`<code>` spans rendered with zero literal backticks), `/faq` (`.site .faq-page` pill search styling) followed by SPA navigation to `/settings/faq` (in-app 9px search styling preserved, zero `↗` glyphs, Lucide SVG icons rendered), `/dashboard` (light) and `/reports` (dark, Sankey + trimmed `ToggleGroup`). Sub-workstreams also verified desktop/tablet/phone layouts in both themes for accounts, forecast tab retention, dashboard customization, keyboard treemap drilldown, recurring reminders, and investment grouping.
- Not verified / held: no Convex deployment or remote push was performed yet, so live `/demo` still runs against the pre-push development backend (category-filtered report count should be rechecked after pushing Convex functions); real Safari (Mac/iOS/iPadOS) and live Plaid/SimpleFIN/Lunch Flow syncs were not exercised. Wave 4 rollout/schema/high-risk items (`convex/reminderDelivery.ts` `sendDue`, `convex/transactions.ts` `importCsv`, 4 unused `convex/schema.ts` indexes, and Plaid/SimpleFIN or workspace-reset structural merges) were intentionally held for explicit sign-off.
