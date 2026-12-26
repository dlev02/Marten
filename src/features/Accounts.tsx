import {
  useAmountsHidden,
  displayMoney as money,
} from "../lib/amountVisibility";
import { useMemo, useRef, useState } from "react";
import { useConvex, useMutation, useQuery } from "../lib/convex";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpDown,
  ArrowUpRight,
  Banknote,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Download,
  EyeOff,
  Landmark,
  Link2,
  Loader2,
  Merge,
  Pencil,
  Plus,
  Unplug,
  Upload,
  WalletCards,
} from "lucide-react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { accountNetWorth, useData, type Metadata } from "../lib/data";
import { matchAccount } from "../lib/transactionImport";
import {
  csv,
  dateLabel,
  download,
  localDate,
  parseCsv,
  parseMoney,
} from "../lib/format";
import {
  Avatar,
  Button,
  Empty,
  Field,
  InfoTip,
  Loading,
  Modal,
  Panel,
  Picker,
  Tabs,
  useTask,
  useToast,
} from "../components/folio/ui";
import { NetWorthChart } from "../components/folio/charts";
import { AccountForm } from "./accounts/AddAccount";
import { ResumeSyncing, StopSyncing } from "./accounts/AccountSync";
import { ConnectionAttention } from "./accounts/ConnectionAttention";
import { PageHeader } from "../components/folio/PageHeader";
import { elapsedLabel, writtenByLabel } from "../lib/provenance";
import "./accounts/accounts.css";

const groups = [
  { kind: "cash", name: "Cash", icon: Banknote, color: "#00a3bd" },
  { kind: "credit", name: "Credit cards", icon: CreditCard, color: "#e89d7c" },
  {
    kind: "investment",
    name: "Retirement & brokerage",
    icon: Landmark,
    color: "#7b9cbd",
  },
  { kind: "loan", name: "Loans", icon: WalletCards, color: "#be9b80" },
  { kind: "asset", name: "Other assets", icon: Landmark, color: "#7ba792" },
] as const;
function rangeStart(period: string, today: string) {
  const end = new Date(today + "T12:00:00");
  if (period === "1M") end.setMonth(end.getMonth() - 1);
  else if (period === "3M") end.setMonth(end.getMonth() - 3);
  else if (period === "6M") end.setMonth(end.getMonth() - 6);
  else if (period === "1Y") end.setFullYear(end.getFullYear() - 1);
  else if (period === "YTD") return `${today.slice(0, 4)}-01-01`;
  else end.setFullYear(end.getFullYear() - 10);
  return localDate(end);
}
const periods = ["1M", "3M", "6M", "YTD", "1Y", "ALL"];
function isSpendingOnlyCash(account: Doc<"accounts">) {
  return (
    account.manual &&
    !account.closed &&
    account.kind === "cash" &&
    account.subtype === "cash" &&
    account.excludeNetWorth &&
    account.balanceCents === 0
  );
}
function isAccountActiveConnection(account: Doc<"accounts">, data: Metadata) {
  if (account.manual) return false;
  if (account.itemId) {
    const item = data.institutions.find((row) => row._id === account.itemId);
    if (item && item.status !== "disconnected") return true;
  }
  if (account.simplefinConnectionId) {
    const conn = data.bridgeConnections.find(
      (row) => row._id === account.simplefinConnectionId,
    );
    if (conn && conn.status !== "disconnected") return true;
  }
  return false;
}
/** Two live copies one connection reports separately; these can merge as they are. */
function isSameActiveConnection(
  a: Doc<"accounts">,
  b: Doc<"accounts">,
  data: Metadata,
) {
  if (!isAccountActiveConnection(a, data) || !isAccountActiveConnection(b, data))
    return false;
  return (
    (!!a.itemId &&
      a.itemId === b.itemId &&
      a.plaidAccountId !== b.plaidAccountId) ||
    (!!a.simplefinConnectionId &&
      a.simplefinConnectionId === b.simplefinConnectionId &&
      a.simplefinAccountId !== b.simplefinAccountId)
  );
}
const lastSynced = (account: Doc<"accounts">) =>
  account.lastSyncedAt ?? account.simplefinUpdatedAt ?? account.updatedAt;
/** The copy to keep: the one the bank still returns, then the fresher one. */
function preferredCopy(account: Doc<"accounts">, other: Doc<"accounts">) {
  if (account.presentInLastSync !== other.presentInLastSync) {
    if (
      account.presentInLastSync === false ||
      other.presentInLastSync === false
    )
      return account.presentInLastSync === false ? other : account;
  }
  return lastSynced(account) > lastSynced(other) ? account : other;
}
function isLikelyDuplicate(a: Doc<"accounts">, b: Doc<"accounts">) {
  if (a._id === b._id || a.closed || b.closed) return false;
  if (a.kind !== b.kind || a.currency !== b.currency) return false;
  const sameInst =
    a.institution.trim().toLowerCase() !== "manual" &&
    a.institution.trim().toLowerCase() === b.institution.trim().toLowerCase();
  if (!sameInst) return false;
  if (a.mask && b.mask && a.mask !== b.mask) return false;
  if (/^\d{4}$/.test(a.mask) && a.mask === b.mask) return true;
  return a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
}
function accountConnection(
  account: Doc<"accounts">,
  institutions: Metadata["institutions"],
  bridgeConnections: Metadata["bridgeConnections"],
): {
  label: string;
  color: string;
  attention?: "reconnect" | "wait" | "admin";
} {
  if (account.manual)
    return {
      label:
        account.kind === "cash" && account.subtype === "cash"
          ? "Manual · cash"
          : "Manual balance",
      color: "var(--muted)",
    };
  if (account.simplefinConnectionId) {
    const conn = bridgeConnections.find(
      (row) => row._id === account.simplefinConnectionId,
    );
    const providerLabel =
      account.bankProvider === "lunchflow"
        ? "Lunch Flow import"
        : "SimpleFIN import";
    if (conn?.status === "error") {
      const attention = conn.attention ?? "reconnect";
      return {
        label: attention === "wait" ? "Update delayed" : "Reconnect needed",
        color: "var(--warning)",
        attention,
      };
    }
    if (conn?.status === "disconnected")
      return { label: "Imports stopped", color: "var(--muted)" };
    if (conn?.status === "syncing")
      return { label: "Updating", color: "var(--blue)" };
    return { label: providerLabel, color: "var(--muted)" };
  }
  const item = institutions.find((row) => row._id === account.itemId);
  if (item?.status === "error" || item?.pendingReconnect) {
    const attention = item.attention ?? "reconnect";
    return {
      label: attention === "wait" ? "Update delayed" : "Reconnect needed",
      color: "var(--warning)",
      attention,
    };
  }
  switch (item?.status) {
    case "connected":
      if (account.presentInLastSync === false)
        return { label: "Not in last bank sync", color: "var(--warning)" };
      return { label: "Connected", color: "var(--positive)" };
    case "syncing":
      return { label: "Updating", color: "var(--blue)" };
    case "disconnected":
      return { label: "Disconnected", color: "var(--muted)" };
    default:
      return { label: "Connection unavailable", color: "var(--muted)" };
  }
}
export function Accounts({ onAddAccount }: { onAddAccount: () => void }) {
  useAmountsHidden();
  const data = useData(),
    navigate = useNavigate(),
    [params, setParams] = useSearchParams(),
    [period, setPeriod] = useState("6M"),
    [showHidden, setShowHidden] = useState(false),
    [collapsed, setCollapsed] = useState<string[]>([]),
    [now] = useState(Date.now);
  const today = data.profile?.demo ? "2026-09-10" : localDate(),
    from = rangeStart(period, today),
    history = useQuery(api.workspace.netWorthHistory, { from, to: today }),
    client = useConvex(),
    toast = useToast();
  const selected = data.accounts.find((a) => a._id === params.get("account"));
  const assets = data.accounts
      .filter((a) => a.kind !== "credit" && a.kind !== "loan")
      .reduce((sum, a) => sum + accountNetWorth(a), 0),
    liabilities = -data.accounts
      .filter((a) => a.kind === "credit" || a.kind === "loan")
      .reduce((sum, a) => sum + accountNetWorth(a), 0),
    netWorth = assets - liabilities;
  const chart = useMemo(
    () =>
      (history?.points ?? []).map((p) => ({
        label: dateLabel(p.date, { month: "short", day: "numeric" }),
        value: p.valueCents,
      })),
    [history],
  );
  const change =
      chart.length > 1 ? chart[chart.length - 1].value - chart[0].value : null,
    changePercent =
      change !== null && chart[0].value
        ? (change / Math.abs(chart[0].value)) * 100
        : null;
  const hiddenCount = data.accounts.filter((a) => a.hidden || a.closed).length;
  const open = (account: Doc<"accounts">) =>
    setParams({ account: account._id });
  // Balance rows are fetched only when exporting; the chart no longer needs them.
  async function exportHistory() {
    const rows = await client.query(api.workspace.balanceHistory, {
      from,
      to: today,
    });
    if (!rows.complete) {
      toast(
        "This period holds too many balance updates to export at once. Choose a shorter period.",
        true,
      );
      return;
    }
    download(
      `marten-balances-${from}-to-${today}.csv`,
      csv([
        ["Date", "Account", "Institution", "Balance"],
        ...rows.rows.map((row) => {
          const a = data.accounts.find((a) => a._id === row.accountId);
          return [
            row.date,
            a?.name ?? "Account",
            a?.institution ?? "",
            (row.balanceCents / 100).toFixed(2),
          ];
        }),
      ]),
    );
  }
  return (
    <>
      <PageHeader title="Accounts">
        <Button
          icon={<Download size={16} />}
          onClick={() => void exportHistory()}
          disabled={!history?.points.length}
        >
          Export balances
        </Button>
        <Button tone="primary" icon={<Plus size={16} />} onClick={onAddAccount}>
          Add account
        </Button>
      </PageHeader>
      <ConnectionAttention onAddAccount={onAddAccount} />
      {!data.accounts.length ? (
        <Panel>
          <Empty
            icon={<WalletCards size={28} />}
            title="See everything you own and owe"
            description="Add your first account to begin tracking your net worth."
            action={<Button onClick={onAddAccount}>Add an account</Button>}
          />
        </Panel>
      ) : (
        <>
          <Panel className="accounts-networth">
            <div className="accounts-networth-top">
              <div>
                <span className="eyebrow">NET WORTH</span>
                <h2 className="account-primary-total">
                  {money(netWorth, false)}
                </h2>
                {change !== null && (
                  <div
                    className={`account-change ${change >= 0 ? "positive" : "negative"}`}
                  >
                    {change >= 0 ? (
                      <ArrowUpRight size={16} />
                    ) : (
                      <ArrowDownRight size={16} />
                    )}
                    <strong>
                      {money(Math.abs(change), false)}{" "}
                      {changePercent !== null &&
                        `(${Math.abs(changePercent).toFixed(1)}%)`}
                    </strong>
                    <span>over this period</span>
                  </div>
                )}
              </div>
              <div
                className="period-control"
                aria-label="Balance history period"
              >
                {periods.map((value) => (
                  <button
                    key={value}
                    className={period === value ? "active" : ""}
                    onClick={() => setPeriod(value)}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>
            {history === undefined ? (
              <Loading text="Loading balance history…" />
            ) : chart.length ? (
              <NetWorthChart
                data={chart}
                id="accounts-overview"
                revealKey={period}
              />
            ) : (
              <Empty
                title="Your history starts here"
                description="New balance updates will build your net worth chart. A balance export from another app fills in the past."
                action={
                  <Button
                    icon={<Upload size={15} />}
                    onClick={() => void navigate("/transactions?import=true")}
                  >
                    Import balance history
                  </Button>
                }
              />
            )}
            <div className="accounts-chart-footer">
              <span>
                {data.profile?.demo
                  ? "Fictional sample balances · through Sep 10, 2026"
                  : `Updated ${dateLabel(today)}`}
              </span>
              <span>
                <span className="chart-dot" />
                Net worth
              </span>
            </div>
          </Panel>
          <div className="accounts-layout">
            <div className="accounts-main">
              <div className="accounts-section-heading">
                <h2>
                  All accounts <span>{data.accounts.length}</span>
                </h2>
                {hiddenCount > 0 && (
                  <button
                    className="text-button"
                    onClick={() => setShowHidden((v) => !v)}
                  >
                    <EyeOff size={14} />
                    {showHidden
                      ? "Hide closed & hidden"
                      : `Show ${hiddenCount} hidden & closed`}
                  </button>
                )}
              </div>
              {groups.map((group) => {
                const accounts = data.accounts.filter(
                  (a) =>
                    a.kind === group.kind &&
                    (showHidden || (!a.hidden && !a.closed)),
                );
                if (!accounts.length) return null;
                const total = accounts.reduce(
                    (sum, a) => sum + (a.closed ? 0 : a.balanceCents),
                    0,
                  ),
                  isCollapsed = collapsed.includes(group.kind);
                return (
                  <Panel className="account-group" key={group.kind}>
                    <button
                      className="account-group-title"
                      onClick={() =>
                        setCollapsed((values) =>
                          isCollapsed
                            ? values.filter((v) => v !== group.kind)
                            : [...values, group.kind],
                        )
                      }
                      aria-expanded={!isCollapsed}
                    >
                      <group.icon size={18} />
                      <h3>{group.name}</h3>
                      <span className="account-group-count">
                        {accounts.length}
                      </span>
                      <strong>{money(total)}</strong>
                      {isCollapsed ? (
                        <ChevronRight size={16} />
                      ) : (
                        <ChevronDown size={16} />
                      )}
                    </button>
                    {!isCollapsed && (
                      <div>
                        {accounts.map((account) => {
                          const values =
                            history?.series.find(
                              (s) => s.accountId === account._id,
                            )?.values ?? [];
                          const accountHistory = (history?.points ?? [])
                            .map((p, index) => ({
                              label: p.date,
                              value: values[index],
                            }))
                            .filter(
                              (p): p is { label: string; value: number } =>
                                p.value !== null && p.value !== undefined,
                            );
                          return (
                            <button
                              className={`account-row ${account.closed || account.hidden ? "account-row-muted" : ""}`}
                              key={account._id}
                              onClick={() => open(account)}
                            >
                              <Avatar
                                name={account.institution}
                                logo={account.logoUrl}
                                color={
                                  account.institution === "Chase"
                                    ? "#1f65a3"
                                    : account.institution === "American Express"
                                      ? "#bb9460"
                                      : undefined
                                }
                              />
                              <span className="account-row-name">
                                <strong>{account.name}</strong>
                                <span>
                                  {account.institution}
                                  {account.mask && ` · ••${account.mask}`}
                                  {account.closed
                                    ? " · Closed"
                                    : account.hidden
                                      ? " · Hidden"
                                      : account.excludeNetWorth
                                        ? " · Excluded"
                                        : ""}
                                </span>
                              </span>
                              <div className="account-row-spark">
                                {accountHistory.length > 1 && (
                                  <NetWorthChart
                                    data={accountHistory}
                                    compact
                                    id={account._id}
                                    color={group.color}
                                  />
                                )}
                              </div>
                              <span className="account-row-value">
                                <strong>
                                  {isSpendingOnlyCash(account)
                                    ? "Spending only"
                                    : money(account.balanceCents)}
                                </strong>
                                {(() => {
                                  if (account.manual && account.writtenBy)
                                    return (
                                      <small>
                                        {writtenByLabel(account.writtenBy, now)}
                                      </small>
                                    );
                                  const status = accountConnection(
                                    account,
                                    data.institutions,
                                    data.bridgeConnections,
                                  );
                                  return status.attention ? (
                                    <small className="account-row-warning">
                                      <AlertCircle size={12} />
                                      {status.label}
                                    </small>
                                  ) : (
                                    <small>{status.label}</small>
                                  );
                                })()}
                              </span>
                              <ChevronRight size={16} />
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </Panel>
                );
              })}
              <button className="account-add-row" onClick={onAddAccount}>
                <Plus size={17} />
                <span>Add another account</span>
              </button>
            </div>
            <aside className="accounts-summary">
              <Panel title="Your balance sheet">
                <div className="balance-sheet-total">
                  <div>
                    <span className="balance-sheet-dot assets" />
                    Assets
                  </div>
                  <strong>{money(assets, false)}</strong>
                </div>
                <div className="balance-sheet-bar">
                  <span
                    style={{
                      width: `${assets + liabilities > 0 ? (assets / (assets + liabilities)) * 100 : 0}%`,
                    }}
                  />
                </div>
                {groups
                  .filter((g) => !["credit", "loan"].includes(g.kind))
                  .map((g) => {
                    const amount = data.accounts
                      .filter((a) => a.kind === g.kind)
                      .reduce((sum, a) => sum + accountNetWorth(a), 0);
                    return amount !== 0 ? (
                      <div className="balance-sheet-line" key={g.kind}>
                        <span>
                          {g.kind === "investment"
                            ? "Retirement & brokerage"
                            : g.name}
                        </span>
                        <strong>{money(amount, false)}</strong>
                      </div>
                    ) : null;
                  })}
                <div className="balance-sheet-total liabilities">
                  <div>
                    <span className="balance-sheet-dot debt" />
                    Liabilities
                  </div>
                  <strong>{money(liabilities, false)}</strong>
                </div>
                {groups
                  .filter((g) => ["credit", "loan"].includes(g.kind))
                  .map((g) => {
                    const amount = -data.accounts
                      .filter((a) => a.kind === g.kind)
                      .reduce((sum, a) => sum + accountNetWorth(a), 0);
                    return amount !== 0 ? (
                      <div className="balance-sheet-line" key={g.kind}>
                        <span>{g.name}</span>
                        <strong>{money(amount, false)}</strong>
                      </div>
                    ) : null;
                  })}
                <div className="balance-sheet-net">
                  <span>Net worth</span>
                  <strong>{money(netWorth, false)}</strong>
                </div>
              </Panel>
            </aside>
          </div>
        </>
      )}
      {selected && (
        <AccountDetail
          account={selected}
          today={today}
          onClose={() => setParams({})}
          onAddAccount={onAddAccount}
        />
      )}
    </>
  );
}

function AccountDetail({
  account,
  today,
  onClose,
  onAddAccount,
}: {
  account: Doc<"accounts">;
  today: string;
  onClose: () => void;
  onAddAccount: () => void;
}) {
  useAmountsHidden();
  const data = useData();
  const connection = accountConnection(
    account,
    data.institutions,
    data.bridgeConnections,
  );
  const navigate = useNavigate(),
    [tab, setTab] = useState("overview"),
    [editing, setEditing] = useState(false),
    [importing, setImporting] = useState(false),
    [merging, setMerging] = useState(false),
    [mergeInitialId, setMergeInitialId] = useState<string | undefined>(),
    [syncAction, setSyncAction] = useState<"stop" | "resume" | null>(null),
    [now] = useState(Date.now);
  const likelyDuplicate = data.accounts.find((other) =>
    isLikelyDuplicate(account, other),
  );
  const accountActive = isAccountActiveConnection(account, data);
  const duplicateActive = likelyDuplicate
    ? isAccountActiveConnection(likelyDuplicate, data)
    : false;
  const bothActiveDuplicate =
    !!likelyDuplicate &&
    accountActive &&
    duplicateActive &&
    !isSameActiveConnection(account, likelyDuplicate, data);
  const mergingInto = data.accounts.find(
    (row) => row._id === account.mergeState?.targetId,
  );
  const missingFromSync =
    accountActive && !account.closed && account.presentInLastSync === false;
  const stopped = account.manual && !account.closed && !account.mergeState;
  const canResumePlaid =
    stopped &&
    data.institutions.some(
      (row) =>
        row._id === account.detachedItemId && row.status !== "disconnected",
    );
  const history = useQuery(api.workspace.balanceHistory, {
    accountId: account._id,
    from: rangeStart("1Y", today),
    to: today,
  });
  const chart = (history?.rows ?? []).map((row) => ({
    label: dateLabel(row.date, { month: "short", day: "numeric" }),
    value: row.balanceCents,
  }));
  const debt = account.kind === "credit" || account.kind === "loan",
    utilization = account.limitCents
      ? Math.max(0, (account.balanceCents / account.limitCents) * 100)
      : null;
  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={account.name}
        drawer
        description={`${account.institution}${account.mask ? ` · ••${account.mask}` : ""}`}
      >
        <div className="account-detail-heading">
          <Avatar
            name={account.institution}
            logo={account.logoUrl}
            size="large"
          />
          <div>
            <span className="eyebrow">
              {debt ? "CURRENT AMOUNT OWED" : "CURRENT BALANCE"}
            </span>
            <h2>
              {isSpendingOnlyCash(account)
                ? "Spending only"
                : money(account.balanceCents)}
            </h2>
          </div>
          <Button icon={<Pencil size={15} />} onClick={() => setEditing(true)}>
            Edit
          </Button>
        </div>
        <div className="account-detail-status">
          <span
            className="status-dot"
            style={{
              background: account.closed
                ? "var(--muted)"
                : missingFromSync
                  ? "var(--warning)"
                  : connection.color,
            }}
          />
          {account.closed
            ? "Closed account"
            : account.manual
              ? account.writtenBy
                ? `Updated by ${account.writtenBy.name}`
                : "Manually updated"
              : missingFromSync
                ? "Not in last bank sync"
                : connection.label}
          {missingFromSync && (
            <InfoTip
              label="About missing accounts"
              text="Your bank left this account out of its latest update. It may be an older copy, or no longer shared with Marten."
            />
          )}
          {account.manual && account.writtenBy && (
            <InfoTip
              label="About assistant updates"
              text="Recorded by an AI connection you approved in Settings → AI connections. Edit the balance to make it yours again."
            />
          )}
          <span>
            {account.manual && account.writtenBy
              ? elapsedLabel(account.writtenBy.at, now)
              : `${account.simplefinConnectionId ? "Imported" : "Updated"} ${new Date(
                  (!account.manual && account.lastSyncedAt) || account.updatedAt,
                ).toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                })}`}
          </span>
        </div>
        <ConnectionAttention
          account={account}
          onBeforeReconnect={onClose}
          onAddAccount={() => {
            onClose();
            onAddAccount();
          }}
        />
        {account.simplefinConnectionId && !connection.attention && (
          <div className="account-notice">
            Bank imports run daily and on request from{" "}
            <Link
              to={`/settings/institutions#connection-${account.bankProvider ?? "simplefin"}`}
              onClick={onClose}
            >
              Bank connections
            </Link>
            . Available history depends on your bank. Posted transactions and
            supported holdings are imported; statement minimums and due dates
            are unavailable.
            {account.simplefinUpdatedAt
              ? ` The provider last updated this balance ${new Date(account.simplefinUpdatedAt).toLocaleString()}.`
              : " The provider did not supply a balance update time."}
          </div>
        )}
        {mergingInto && (
          <div className="account-notice account-duplicate-notice">
            <span>Merging into {mergingInto.name} didn’t finish.</span>
            <Button
              onClick={() => {
                setMergeInitialId(mergingInto._id);
                setMerging(true);
              }}
            >
              Finish merging
            </Button>
          </div>
        )}
        {likelyDuplicate && !account.closed && !account.mergeState && (
          <div className="account-notice account-duplicate-notice">
            {bothActiveDuplicate ? (
              <>
                <span>
                  This looks like the same account as {likelyDuplicate.name}
                  {likelyDuplicate.mask ? ` · ••${likelyDuplicate.mask}` : ""},
                  and both are still syncing. Stop syncing the older account
                  first, then merge them.
                </span>
              </>
            ) : (
              <>
                <span>
                  This looks like the same account as {likelyDuplicate.name}
                  {likelyDuplicate.mask ? ` · ••${likelyDuplicate.mask}` : ""}
                  {!duplicateActive ? ", which is no longer connected" : ""}.
                </span>
                <Button
                  onClick={() => {
                    setMergeInitialId(likelyDuplicate._id);
                    setMerging(true);
                  }}
                >
                  Review
                </Button>
              </>
            )}
          </div>
        )}
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { value: "overview", label: "Overview" },
            { value: "history", label: "Balance history" },
          ]}
        />
        {tab === "overview" ? (
          <div className="account-detail-content">
            <div className="account-detail-chart">
              {history === undefined ? (
                <Loading />
              ) : chart.length ? (
                <NetWorthChart data={chart} id={`detail-${account._id}`} />
              ) : (
                <Empty title="No balance history yet" />
              )}
            </div>
            {utilization !== null && (
              <div className="utilization">
                <div>
                  <span>Credit utilization</span>
                  <strong>{utilization.toFixed(1)}%</strong>
                </div>
                <div className="utilization-track">
                  <span style={{ width: `${Math.min(utilization, 100)}%` }} />
                </div>
                <small>
                  {money(account.balanceCents)} of {money(account.limitCents!)}{" "}
                  limit
                </small>
              </div>
            )}
            <dl className="account-facts">
              <div>
                <dt>Account type</dt>
                <dd>{account.subtype}</dd>
              </div>
              {account.availableCents !== undefined && (
                <div>
                  <dt>Available balance</dt>
                  <dd>{money(account.availableCents)}</dd>
                </div>
              )}
              {account.apy !== undefined && (
                <div>
                  <dt>Annual percentage yield</dt>
                  <dd>{account.apy.toFixed(2)}%</dd>
                </div>
              )}
              {account.statementCents !== undefined && (
                <div>
                  <dt>Statement balance</dt>
                  <dd>{money(account.statementCents)}</dd>
                </div>
              )}
              {account.minimumCents !== undefined && (
                <div>
                  <dt>Minimum payment</dt>
                  <dd>{money(account.minimumCents)}</dd>
                </div>
              )}
              {account.dueDate && (
                <div>
                  <dt>Payment due</dt>
                  <dd>{dateLabel(account.dueDate)}</dd>
                </div>
              )}
              {account.statementDate && (
                <div>
                  <dt>Statement date</dt>
                  <dd>{dateLabel(account.statementDate)}</dd>
                </div>
              )}
              <div>
                <dt>Included in net worth</dt>
                <dd>
                  {account.excludeNetWorth || account.closed ? "No" : "Yes"}
                </dd>
              </div>
              <div>
                <dt>Currency</dt>
                <dd>{account.currency}</dd>
              </div>
            </dl>
            <Button
              className="account-transactions-link"
              icon={<ArrowRight size={16} />}
              onClick={() => {
                onClose();
                void navigate(`/transactions?account=${account._id}`);
              }}
            >
              View transactions
            </Button>
            {accountActive && !account.closed && (
              <Button
                className="account-transactions-link"
                icon={<Unplug size={16} />}
                onClick={() => setSyncAction("stop")}
              >
                Stop syncing this account
              </Button>
            )}
            {(canResumePlaid || (stopped && account.detachedProvider)) && (
              <Button
                className="account-transactions-link"
                icon={<Link2 size={16} />}
                onClick={() => {
                  if (canResumePlaid) return setSyncAction("resume");
                  onClose();
                  void navigate(
                    `/settings/institutions#${account.detachedProvider}`,
                  );
                }}
              >
                Resume syncing
              </Button>
            )}
            {!account.closed && !account.mergeState && (
              <Button
                className="account-transactions-link"
                icon={<Merge size={16} />}
                onClick={() => {
                  setMergeInitialId(
                    bothActiveDuplicate ? undefined : likelyDuplicate?._id,
                  );
                  setMerging(true);
                }}
              >
                Merge a duplicate account
              </Button>
            )}
          </div>
        ) : (
          <div className="account-detail-content">
            <div className="account-history-actions">
              <Button
                icon={<Download size={15} />}
                disabled={!history?.rows.length || !history.complete}
                onClick={() =>
                  download(
                    `marten-${account.name}-balances.csv`,
                    csv([
                      ["Date", "Balance"],
                      ...(history?.rows ?? []).map((row) => [
                        row.date,
                        (row.balanceCents / 100).toFixed(2),
                      ]),
                    ]),
                  )
                }
              >
                Export CSV
              </Button>
              <Button
                icon={<Upload size={15} />}
                onClick={() => setImporting(true)}
              >
                Import CSV
              </Button>
            </div>
            <p className="muted">
              Past year · {history?.rows.length ?? 0} balance updates
            </p>
            {history === undefined ? (
              <Loading />
            ) : (
              <div className="account-history-list">
                {[...history.rows].reverse().map((row) => (
                  <div key={row._id}>
                    <span>{dateLabel(row.date)}</span>
                    <strong>{money(row.balanceCents)}</strong>
                  </div>
                ))}
                {!history.rows.length && (
                  <Empty title="No balance history yet" />
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
      {editing && (
        <EditAccountModal
          account={account}
          onClose={() => setEditing(false)}
        />
      )}
      {importing && (
        <BalanceImport account={account} onClose={() => setImporting(false)} />
      )}
      {syncAction === "stop" && (
        <StopSyncing
          account={account}
          onClose={() => setSyncAction(null)}
          onLeave={onClose}
        />
      )}
      {syncAction === "resume" && (
        <ResumeSyncing
          account={account}
          onClose={() => setSyncAction(null)}
        />
      )}
      {merging && (
        <MergeAccount
          account={account}
          initialOtherId={mergeInitialId}
          onClose={() => setMerging(false)}
          onMerged={() => {
            setMerging(false);
            onClose();
          }}
        />
      )}
    </>
  );
}
function EditAccountModal({
  account,
  onClose,
}: {
  account: Doc<"accounts">;
  onClose: () => void;
}) {
  const [dirty, setDirty] = useState(false);
  return (
    <Modal
      open
      onClose={onClose}
      title="Edit account"
      dirty={dirty}
      dirtyLabel="this account"
    >
      <AccountForm
        key={account._id}
        account={account}
        onSaved={onClose}
        onDirtyChange={setDirty}
      />
    </Modal>
  );
}
/**
 * Combines a duplicate into another open account of the same type. When only
 * one side is connected it is always kept, so bank syncs keep updating it;
 * otherwise the owner can swap which copy survives.
 */
function MergeAccount({
  account,
  initialOtherId,
  onClose,
  onMerged,
}: {
  account: Doc<"accounts">;
  initialOtherId?: string;
  onClose: () => void;
  onMerged: () => void;
}) {
  useAmountsHidden();
  const data = useData(),
    merge = useMutation(api.workspace.mergeAccounts),
    [otherId, setOtherId] = useState(initialOtherId ?? ""),
    // Chosen once per pair: a sync finishing in the background never swaps it.
    [keepId, setKeepId] = useState(() => {
      const initial = data.accounts.find((a) => a._id === initialOtherId);
      return initial ? preferredCopy(account, initial)._id : undefined;
    }),
    [confirmedSame, setConfirmedSame] = useState(false),
    [progress, setProgress] = useState(""),
    { busy, run } = useTask();
  const accountActive = isAccountActiveConnection(account, data);
  const candidates = data.accounts.filter(
    (a) =>
      a._id !== account._id &&
      !a.closed &&
      a.kind === account.kind &&
      a.currency === account.currency &&
      (!a.mergeState || a.mergeState.targetId === account._id),
  );
  const optionFor = (other: Doc<"accounts">) => {
    const otherActive = isAccountActiveConnection(other, data);
    const disabled =
      accountActive &&
      otherActive &&
      !isSameActiveConnection(account, other, data);
    return {
      value: other._id,
      label: `${other.name}${other.mask ? ` · ••${other.mask}` : ""}`,
      group: isLikelyDuplicate(account, other)
        ? "Likely duplicate"
        : "Other accounts",
      disabled,
      detail: disabled
        ? "Still connected"
        : other.institution !== "Manual"
          ? other.institution
          : "Manual account",
    };
  };
  const likely = candidates.filter((a) => isLikelyDuplicate(account, a));
  const rest = candidates.filter((a) => !isLikelyDuplicate(account, a));
  const options = [...likely.map(optionFor), ...rest.map(optionFor)];
  const other = candidates.find((a) => a._id === otherId);
  const otherActive = other ? isAccountActiveConnection(other, data) : false;
  const started = account.mergeState ?? other?.mergeState;
  const locked = !other
    ? undefined
    : started
      ? started.targetId
      : accountActive !== otherActive
        ? (accountActive ? account : other)._id
        : undefined;
  const keep = !other
    ? null
    : (locked ?? keepId) === account._id
      ? account
      : other;
  const remove = !other || !keep ? null : keep._id === account._id ? other : account;
  const preview = useQuery(
    api.workspace.previewAccountMerge,
    keep && remove ? { sourceId: remove._id, targetId: keep._id } : "skip",
  );
  const needsAcknowledge =
    !!preview &&
    preview.eligible &&
    (!preview.sameInstitutionAndMask || preview.bothActiveSameConnection);
  const canSubmit =
    !!keep &&
    !!remove &&
    !!preview?.eligible &&
    (!needsAcknowledge || confirmedSame) &&
    !busy;
  async function submit() {
    if (!keep || !remove) return;
    const done = await run(async () => {
      let moved = 0,
        matched = 0;
      for (;;) {
        const step = await merge({
          sourceId: remove._id,
          targetId: keep._id,
        });
        moved += step.moved;
        matched += step.matched;
        setProgress(`Moved ${moved} records, combined ${matched} duplicates…`);
        if (step.done) break;
      }
    }, `Merged into ${keep.name}`);
    if (done) onMerged();
  }
  const cardDetail = (row: Doc<"accounts">) => {
    if (row.presentInLastSync === false) return "Not in last sync";
    const synced = row.lastSyncedAt ?? row.simplefinUpdatedAt;
    return `${accountConnection(row, data.institutions, data.bridgeConnections).label} · ${synced ? "Synced" : "Updated"} ${new Date(
      synced ?? row.updatedAt,
    ).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
  };
  return (
    <Modal
      open
      busy={busy}
      onClose={onClose}
      title="Merge duplicate accounts"
      description="Combine history from two copies of the same account into one."
    >
      <div className="balance-import">
        <Field label="Other account">
          <Picker
            label="Account to merge with"
            value={otherId}
            onChange={(value) => {
              const next = candidates.find((a) => a._id === value);
              setOtherId(value);
              setKeepId(next && preferredCopy(account, next)._id);
              setConfirmedSame(false);
            }}
            options={options}
            placeholder="Choose an account…"
            disabled={busy || !!account.mergeState}
          />
        </Field>
        {!candidates.length && (
          <div className="account-notice">
            No other open {account.kind} accounts are available to merge with.
          </div>
        )}
        {keep && remove && (
          <div className="merge-cards">
            <div className="merge-card keep">
              <span className="merge-card-tag">Keep</span>
              <div>
                <strong>
                  {keep.name}
                  {keep.mask ? ` · ••${keep.mask}` : ""}
                </strong>
                <small>
                  {keep.institution} · {cardDetail(keep)}
                </small>
              </div>
              <strong className="amount">{money(keep.balanceCents)}</strong>
            </div>
            {!locked && (
              <Button
                className="merge-swap"
                icon={<ArrowUpDown size={14} />}
                disabled={busy}
                onClick={() => {
                  setKeepId(remove._id);
                  setConfirmedSame(false);
                }}
              >
                Swap
              </Button>
            )}
            <div className="merge-card remove">
              <span className="merge-card-tag">Remove</span>
              <div>
                <strong>
                  {remove.name}
                  {remove.mask ? ` · ••${remove.mask}` : ""}
                </strong>
                <small>
                  {remove.institution} · {cardDetail(remove)}
                </small>
              </div>
              <strong className="amount">{money(remove.balanceCents)}</strong>
            </div>
          </div>
        )}
        {keep?.presentInLastSync === false &&
          remove?.presentInLastSync === true && (
            <div className="institution-error" role="alert">
              <AlertCircle size={16} />
              <span>
                Your bank left the account you’re keeping out of its last sync,
                so it may stop updating. Swap to keep the other one.
              </span>
            </div>
          )}
        {keep && remove && preview === undefined && (
          <Loading text="Checking transactions and duplicates…" />
        )}
        {preview && !preview.eligible && (
          <div className="institution-error" role="alert">
            <AlertCircle size={16} />
            <span>{preview.blockReason}</span>
          </div>
        )}
        {preview && preview.eligible && (
          <>
            <div className="account-notice merge-preview">
              <strong>What will happen</strong>
              <p>
                {preview.transactionsToMove.toLocaleString()}
                {preview.capped ? "+" : ""}{" "}
                {preview.transactionsToMove === 1
                  ? "transaction moves"
                  : "transactions move"}
                . {preview.duplicateTransactions.toLocaleString()}{" "}
                {preview.duplicateTransactions === 1
                  ? "duplicate is"
                  : "duplicates are"}{" "}
                combined.
                {preview.pendingDropped > 0
                  ? ` ${preview.pendingDropped} stale pending ${preview.pendingDropped === 1 ? "row is" : "rows are"} removed.`
                  : ""}
                {preview.netWorthImpactCents !== 0 && (
                  <>
                    {" "}
                    Net worth changes by{" "}
                    <span
                      className="amount"
                      style={{ whiteSpace: "nowrap" }}
                    >
                      {preview.netWorthImpactCents > 0 ? "+" : "−"}
                      {money(Math.abs(preview.netWorthImpactCents))}
                    </span>
                    , removing the duplicate balance.
                  </>
                )}
              </p>
              {preview.holdingsConflict && (
                <p>
                  The kept account’s current investment positions stay; stale
                  positions on the removed copy are discarded instead of doubled.
                </p>
              )}
              <p>
                This can’t be undone. Notes, tags, categories, and receipts are
                kept.
              </p>
            </div>
            {needsAcknowledge && (
              <label className="settings-acknowledge">
                <input
                  type="checkbox"
                  checked={confirmedSame}
                  disabled={busy}
                  onChange={(e) => setConfirmedSame(e.target.checked)}
                />
                These are the same account.
              </label>
            )}
          </>
        )}
        {progress && (
          <p role="status" className="muted">
            {progress}
          </p>
        )}
        <div className="modal-actions">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            tone="danger"
            disabled={!canSubmit}
            onClick={() => void submit()}
            icon={busy ? <Loader2 size={16} className="spin" /> : undefined}
          >
            {busy ? "Merging…" : "Merge accounts"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
function BalanceImport({
  account,
  onClose,
}: {
  account: Doc<"accounts">;
  onClose: () => void;
}) {
  useAmountsHidden();
  const input = useRef<HTMLInputElement>(null),
    [rows, setRows] = useState<{ date: string; balanceCents: number }[]>([]),
    [filename, setFilename] = useState(""),
    importRows = useMutation(api.workspace.importBalances),
    { busy, run } = useTask();
  async function read(file?: File) {
    if (!file) return;
    await run(async () => {
      if (file.size > 1024 * 1024)
        throw new Error("Choose a CSV smaller than 1 MB.");
      const parsed = parseCsv(await file.text());
      if (parsed.length < 2)
        throw new Error(
          "The CSV needs a Date and Balance header with at least one row.",
        );
      const header = parsed[0].map((h) => h.trim().toLowerCase()),
        di = header.indexOf("date"),
        bi = header.indexOf("balance"),
        ai = header.indexOf("account");
      if (di < 0 || bi < 0)
        throw new Error("Use columns named Date and Balance.");
      // A multi-account export (such as Monarch's) contributes only this
      // account's rows here; the Transactions import handles every account.
      const ownRows =
        ai < 0
          ? parsed.slice(1)
          : parsed
              .slice(1)
              .filter(
                (values) =>
                  matchAccount(values[ai] ?? "", [account]) === account._id,
              );
      if (ai >= 0 && !ownRows.length)
        throw new Error(
          "No rows in this file belong to this account. To import several accounts at once, use Import on the Transactions page.",
        );
      // Monarch lists debts as negative balances; Marten stores the amount owed.
      const invert =
        ai >= 0 && (account.kind === "credit" || account.kind === "loan");
      const next = ownRows.map((values, index) => {
        const date = values[di]?.trim();
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(date ?? "") ||
          !Number.isFinite(Date.parse(date)) ||
          new Date(date).toISOString().slice(0, 10) !== date
        )
          throw new Error(`Row ${index + 2}: use YYYY-MM-DD for the date.`);
        const balanceCents = parseMoney(values[bi] ?? "");
        return { date, balanceCents: invert ? -balanceCents : balanceCents };
      });
      if (next.length > 5000)
        throw new Error("Import at most 5,000 dates at once.");
      setRows(next);
      setFilename(file.name);
    });
  }
  async function submit() {
    const success = await run(async () => {
      for (let i = 0; i < rows.length; i += 100)
        await importRows({
          accountId: account._id,
          rows: rows.slice(i, i + 100),
        });
    }, "Balance history imported");
    if (success) onClose();
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Import balance history"
      description={`Add historical balances to ${account.name}.`}
    >
      <div className="balance-import">
        <p>
          Use a CSV with <strong>Date</strong> and <strong>Balance</strong>{" "}
          columns. Dates should use YYYY-MM-DD and balances should be dollar
          amounts. A Monarch Money balance export works too; only rows for this
          account are used.
        </p>
        <div className="account-notice">
          An imported date replaces its existing historical balance. Your
          current account balance stays unchanged.
        </div>
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          aria-label="Choose balance CSV"
          onChange={(e) => void read(e.target.files?.[0])}
          hidden
        />
        <Button
          onClick={() => input.current?.click()}
          icon={<Upload size={16} />}
          disabled={busy}
        >
          {filename || "Choose CSV"}
        </Button>
        {rows.length > 0 && (
          <Field label={`${rows.length} balances ready to import`}>
            <div className="balance-preview">
              {rows.slice(0, 5).map((row, index) => (
                <div key={index}>
                  <span>{row.date}</span>
                  <strong>{money(row.balanceCents)}</strong>
                </div>
              ))}
            </div>
          </Field>
        )}
        <div className="modal-actions">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            tone="primary"
            onClick={() => void submit()}
            disabled={busy || !rows.length}
            icon={
              busy ? <Loader2 size={16} className="spin" /> : <CheckIcon />
            }
          >
            {busy
              ? "Importing…"
              : rows.length
                ? `Import ${rows.length} balances`
                : "Import balances"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
function CheckIcon() {
  useAmountsHidden();
  return <ArrowRight size={16} />;
}
