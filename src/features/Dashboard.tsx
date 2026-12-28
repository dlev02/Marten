import {
  useAmountsHidden,
  displayMoney as money,
} from "../lib/amountVisibility";
import {
  SortableList,
  SortableItem,
  SortableHandle,
} from "../components/folio/SortableList";
import { useMemo, useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "../lib/convex";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  LayoutGrid,
  Plus,
  WalletCards,
} from "lucide-react";
import { api } from "../../convex/_generated/api";
import { recurringDates } from "../../convex/lib/finance";
import { accountNetWorth, useData } from "../lib/data";
import { lookups } from "../lib/lookups";
import {
  dateLabel,
  localDate,
  monthEnd,
  monthOffset,
  monthStart,
  message,
} from "../lib/format";
import {
  Avatar,
  Button,
  Empty,
  IconButton,
  Loading,
  Modal,
  Panel,
  useToast,
} from "../components/folio/ui";
import {
  FlowChart,
  NetWorthChart,
  SpendingDonut,
} from "../components/folio/charts";
import { PageHeader, AddAccountButton } from "../components/folio/PageHeader";
import { Select } from "../components/folio/Select";
import { CreditScoreWidget, InvestmentsWidget } from "./dashboard/widgets";
import { ConnectionAttention } from "./accounts/ConnectionAttention";
import { useRecurringPayments } from "./Recurring";
const widgetNames: Record<string, string> = {
  netWorth: "Net worth",
  transactions: "Recent transactions",
  recurring: "Upcoming recurring",
  spending: "Spending this month",
  cashFlow: "Cash flow",
  investments: "Investments",
  creditScore: "Credit score",
};
const defaultWidgets = [
  "netWorth",
  "transactions",
  "recurring",
  "spending",
  "cashFlow",
];
export function Dashboard({ onAddAccount }: { onAddAccount: () => void }) {
  useAmountsHidden();
  const data = useData(),
    navigate = useNavigate();
  const today = localDate(),
    from = monthStart(),
    to = monthEnd(),
    sixMonths = monthOffset(from, -5);
  const widgets = data.profile?.widgets?.length
    ? data.profile.widgets.filter((w) => w in widgetNames)
    : defaultWidgets;
  // Only the Cash Flow widget needs the six-month timeline. Keep its query
  // arguments identical to /cash-flow so both views share a cache entry.
  const report = useQuery(
    api.transactions.reportSummary,
    widgets.includes("cashFlow")
      ? {
          from,
          to,
          timelineFrom: sixMonths,
          timelineTo: to,
          groupBy: "category",
        }
      : widgets.includes("spending")
        ? { from, to }
        : "skip",
  );
  const recent = usePaginatedQuery(
    api.transactions.list,
    widgets.includes("transactions") ? { from, to } : "skip",
    { initialNumItems: 10 },
  );
  const history = useQuery(
    api.workspace.netWorthHistory,
    widgets.includes("netWorth")
      ? {
          from: sixMonths,
          to: today,
        }
      : "skip",
  );
  const [customize, setCustomize] = useState(false),
    [range, setRange] = useState("6M"),
    [activeSpending, setActiveSpending] = useState<string | null>(null);
  const byId = lookups(data);
  const flow = useMemo(() => {
    const months = report?.timelineMonths ?? [];
    const income = months.reduce((sum, month) => sum + month.income, 0);
    const expense = months.reduce((sum, month) => sum + month.expense, 0);
    return { months, income, expense, savings: income - expense };
  }, [report?.timelineMonths]);
  const networth = data.accounts
    .filter((a) => a.currency === "USD")
    .reduce((sum, a) => sum + accountNetWorth(a), 0);
  const chart = useMemo(() => {
    const cutoff =
      range === "1M"
        ? monthOffset(from, -1)
        : range === "3M"
          ? monthOffset(from, -2)
          : sixMonths;
    return (history?.points ?? [])
      .filter((p) => p.date >= cutoff)
      .map((p) => ({
        date: p.date,
        label: dateLabel(p.date, { month: "short", day: "numeric" }),
        value: p.valueCents,
      }));
  }, [history, range, from, sixMonths]);
  const change = chart.length > 1 ? networth - chart[0].value : 0;
  const payments = useRecurringPayments(
    from,
    to,
    widgets.includes("recurring"),
  );
  const paid = new Set(
    payments?.filter((p) => p.paid).map((p) => `${p.recurringId}:${p.date}`),
  );
  const schedules = data.recurring
    .filter((r) => r.active)
    .flatMap((r) => {
      const merchant = byId.merchants.get(r.merchantId);
      return recurringDates(r.nextDate, r.frequency, today, to)
        .filter((date) => !paid.has(`${r._id}:${date}`))
        .map((date) => ({
          ...r,
          date,
          name: r.name ?? merchant?.name ?? "Recurring transaction",
          account: byId.accounts.get(r.accountId)?.name ?? "",
          color: merchant?.color,
          logo: merchant?.resolvedLogoUrl,
        }));
    })
    .map((r) => ({ ...r, kind: "schedule" as const }));
  // A card or loan statement is due every month, so it belongs with upcoming items.
  const statements = data.accounts
    .map((a) => {
      const statement = a.statementReminder ?? a;
      return {
        ...a,
        dueDate: statement.dueDate,
        minimumCents: statement.minimumCents,
        statementCents: statement.statementCents,
      };
    })
    .filter(
      (a) =>
        (a.kind === "credit" || a.kind === "loan") &&
        !a.closed &&
        !!a.dueDate &&
        a.dueDate >= today &&
        a.dueDate <= to &&
        a.statementPaidDate !== a.dueDate &&
        (a.paymentPlan === "minimum"
          ? a.minimumCents !== undefined
          : a.statementCents !== undefined),
    )
    .map((a) => ({
      _id: a._id,
      kind: "statement" as const,
      date: a.dueDate!,
      name: `${a.name} statement`,
      account:
        a.paymentPlan === "minimum" ? "Minimum payment" : "Statement balance",
      color: undefined,
      logo: a.logoUrl,
      amountCents:
        a.paymentPlan === "minimum" ? a.minimumCents! : a.statementCents!,
    }));
  const allUpcoming = [...schedules, ...statements].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  const upcoming = allUpcoming.slice(0, 4);
  const remainingUpcoming = Math.max(0, allUpcoming.length - upcoming.length);
  const dueThisMonthCents = allUpcoming
    .filter((r) => r.kind === "statement" || r.amountCents > 0)
    .reduce((sum, r) => sum + r.amountCents, 0);
  const loaded = report !== undefined;
  const panels: Record<string, React.ReactNode> = {
    netWorth: (
      <Panel
        title="Net worth"
        className="dashboard-networth"
        action={
          <button
            className="text-link subtle-link"
            onClick={() => {
              void navigate("/accounts");
            }}
          >
            View accounts <ArrowRight size={14} />
          </button>
        }
      >
        <div className="networth-top">
          <div>
            <div className="hero-value">{money(networth, false)}</div>
            <div className={`change ${change < 0 ? "negative" : "positive"}`}>
              {change < 0 ? <ArrowDown size={14} /> : <ArrowUp size={14} />}
              <strong>{money(Math.abs(change), false)}</strong>
              <span>
                in the last{" "}
                {range === "1M"
                  ? "month"
                  : range === "3M"
                    ? "3 months"
                    : "6 months"}
              </span>
            </div>
          </div>
          <Select
            aria-label="Net worth period"
            className="small-select"
            value={range}
            onValueChange={setRange}
            options={[
              { value: "1M", label: "1M" },
              { value: "3M", label: "3M" },
              { value: "6M", label: "6M" },
            ]}
          />
        </div>
        {history ? (
          chart.length ? (
            <NetWorthChart data={chart} revealKey={range} />
          ) : (
            <Empty
              title="Your history starts here"
              description="Balance history will build as your accounts update."
            />
          )
        ) : (
          <Loading text="Loading balance history…" />
        )}
      </Panel>
    ),
    transactions: (
      <Panel
        title="Recent transactions"
        action={
          <Link className="text-link subtle-link" to="/transactions">
            View all <ArrowRight size={14} />
          </Link>
        }
      >
        {recent.status === "LoadingFirstPage" ? (
          <Loading />
        ) : recent.results.length ? (
          <div className="dashboard-transactions">
            {recent.results.slice(0, 5).map((tx) => {
              const m = tx.merchantId
                  ? byId.merchants.get(tx.merchantId)
                  : undefined,
                c = tx.categoryId
                  ? byId.categories.get(tx.categoryId)
                  : undefined;
              return (
                <button
                  className="dashboard-tx-row"
                  key={tx._id}
                  onClick={() => {
                    void navigate(`/transactions?transaction=${tx._id}`);
                  }}
                >
                  <Avatar
                    name={m?.name ?? tx.originalName}
                    logo={m?.resolvedLogoUrl}
                    color={m?.color}
                  />
                  <span className="row-title">
                    <strong>{m?.name ?? tx.originalName}</strong>
                    <small>
                      {c?.name} ·{" "}
                      {dateLabel(tx.date, { month: "short", day: "numeric" })}
                    </small>
                  </span>
                  <span
                    className={`amount ${tx.amountCents < 0 ? "positive" : ""}`}
                  >
                    {tx.amountCents < 0 ? "+" : ""}
                    {money(Math.abs(tx.amountCents))}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <Empty
            title="Your transactions will appear here"
            description="Connect an account to bring in your spending."
          />
        )}
      </Panel>
    ),
    recurring: (
      <Panel
        title={
          <span className="panel-title-inline">
            Upcoming recurring
            {payments && dueThisMonthCents > 0 && (
              <span className="panel-title-meta">
                {money(dueThisMonthCents)} due this month
              </span>
            )}
          </span>
        }
        action={
          <Link className="text-link subtle-link" to="/recurring">
            View all <ArrowRight size={14} />
          </Link>
        }
      >
        {!payments ? (
          <Loading text="Checking payments…" />
        ) : upcoming.length ? (
          <>
            {upcoming.map((r) => (
              <button
                className="recurring-mini-row"
                key={`${r._id}-${r.date}`}
                onClick={() => {
                  void navigate("/recurring");
                }}
              >
                <span className="date-tile">
                  <small>{dateLabel(r.date, { month: "short" })}</small>
                  <strong>{Number(r.date.slice(8))}</strong>
                </span>
                <Avatar
                  name={
                    r.kind === "statement"
                      ? r.name.replace(/ statement$/, "")
                      : r.name
                  }
                  color={r.color}
                  logo={r.logo}
                />
                <span className="row-title">
                  <strong>{r.name}</strong>
                  <small>{r.account}</small>
                </span>
                <strong className="amount">
                  {money(Math.abs(r.amountCents))}
                </strong>
              </button>
            ))}
            {remainingUpcoming > 0 && (
              <Link className="panel-footer-link" to="/recurring">
                +{remainingUpcoming} more this month
              </Link>
            )}
          </>
        ) : data.recurring.some((r) => r.active) ? (
          <Empty
            title="Nothing else due this month"
            description="Your next bills and subscriptions will show here as they come due."
          />
        ) : (
          <Empty
            title="Nothing coming up this month"
            description="Add recurring bills and subscriptions to see what’s next."
            action={
              <Button
                icon={<Plus size={16} />}
                onClick={() => {
                  void navigate("/recurring?add=recurring");
                }}
              >
                Add recurring
              </Button>
            }
          />
        )}
      </Panel>
    ),
    spending: (
      <Panel
        title="Spending this month"
        action={
          <Link className="text-link subtle-link" to="/cash-flow">
            View cash flow <ArrowRight size={14} />
          </Link>
        }
      >
        {!loaded ? (
          <Loading text="Calculating monthly spending…" />
        ) : report.spending.length ? (
          <div className="spending-widget">
            <SpendingDonut
              data={report.spending.filter((s) => s.value > 0)}
              total={report.expense}
              active={activeSpending}
              onHover={setActiveSpending}
            />
            <div
              className="spending-legend"
              onMouseLeave={() => setActiveSpending(null)}
            >
              {report.spending.slice(0, 5).map((s) => (
                <button
                  key={s.id}
                  className={activeSpending === s.id ? "active" : ""}
                  onMouseEnter={() => setActiveSpending(s.id)}
                  onFocus={() => setActiveSpending(s.id)}
                  onBlur={() => setActiveSpending(null)}
                  onClick={() => {
                    void navigate("/cash-flow");
                  }}
                >
                  <span className="color-dot" style={{ background: s.color }} />
                  <span>{s.name}</span>
                  <strong>{money(s.value, false)}</strong>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <Empty
            title="A fresh start"
            description="Your monthly spending will take shape here."
          />
        )}
      </Panel>
    ),
    cashFlow: (
      <Panel
        title="Cash flow"
        className="dashboard-cashflow"
        action={
          <Link className="text-link subtle-link" to="/cash-flow">
            View cash flow <ArrowRight size={14} />
          </Link>
        }
      >
        {!loaded ? (
          <Loading text="Calculating cash flow…" />
        ) : (
          <>
            <div className="cashflow-summary compact">
              <div>
                <span>Income</span>
                <strong className="positive">
                  {money(flow.income, false)}
                </strong>
              </div>
              <div>
                <span>Expenses</span>
                <strong>{money(flow.expense, false)}</strong>
              </div>
              <div>
                <span>Cash flow</span>
                <strong>{money(flow.savings, false)}</strong>
              </div>
              <span className="muted flow-period">Last 6 months</span>
            </div>
            <FlowChart data={flow.months} />
          </>
        )}
      </Panel>
    ),
    investments: <InvestmentsWidget />,
    creditScore: <CreditScoreWidget />,
  };
  return (
    <>
      <PageHeader title="Dashboard">
        <Button
          icon={<LayoutGrid size={16} />}
          onClick={() => setCustomize(true)}
        >
          Customize
        </Button>
        <AddAccountButton onClick={onAddAccount} />
      </PageHeader>
      <ConnectionAttention compact />
      {!data.accounts.length && (
        <div className="welcome-banner">
          <div className="welcome-icon">
            <WalletCards size={25} />
          </div>
          <div>
            <h2>Everything starts with an account.</h2>
            <p>
              Connect a bank or add an account to see your finances together.
            </p>
          </div>
          <Button
            tone="primary"
            onClick={onAddAccount}
            icon={<Plus size={16} />}
          >
            Add your first account
          </Button>
        </div>
      )}
      {report?.complete === false && (
        <p role="status">
          This period exceeds the transaction limit. Dashboard report totals are
          partial.
        </p>
      )}
      <div className="dashboard-grid">
        {widgets.map((w) => (
          <div className={`dashboard-widget widget-${w}`} key={w}>
            {panels[w]}
          </div>
        ))}
      </div>
      {customize && (
        <CustomizeDashboard
          onClose={() => setCustomize(false)}
          initial={widgets}
        />
      )}
    </>
  );
}
function CustomizeDashboard({
  onClose,
  initial,
}: {
  onClose: () => void;
  initial: string[];
}) {
  const save = useMutation(api.workspace.saveProfile),
    toast = useToast();
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  const order = pendingOrder ?? initial;
  // Changes apply as they are made; closing the dialog never discards them.
  function commit(next: string[]) {
    if (!next.length) return;
    setPendingOrder(next);
    return save({ widgets: next })
      .then(() => true)
      .catch((error: unknown) => {
        setPendingOrder((current) => (current === next ? null : current));
        toast(message(error), true);
        return false;
      });
  }
  function move(key: string, index: number) {
    const updated = order.filter((w) => w !== key);
    updated.splice(Math.max(0, Math.min(index, updated.length)), 0, key);
    void commit(updated);
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Customize dashboard"
      description="Choose what you see and arrange it the way it appears on your dashboard."
      className="customize-modal"
    >
      <div className="reorder-list">
        <SortableList
          ids={order}
          onReorder={commit}
          layout="grid"
          className="reorder-grid"
        >
          {(sorted) => (
            <>
              {Object.keys(widgetNames)
                .sort((a, b) => {
                  const ai = sorted.indexOf(a),
                    bi = sorted.indexOf(b);
                  return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
                })
                .map((w) => (
                  <SortableItem
                    id={w}
                    name={widgetNames[w]}
                    disabled={!order.includes(w)}
                    className={`reorder-row${w === "cashFlow" ? " reorder-wide" : ""}${order.includes(w) ? "" : " reorder-off"}`}
                    key={w}
                  >
                    <SortableHandle
                      name={widgetNames[w]}
                      disabled={!order.includes(w)}
                    />
                    <label>
                      <input
                        type="checkbox"
                        checked={order.includes(w)}
                        disabled={order.length === 1 && order.includes(w)}
                        onChange={(e) =>
                          void commit(
                            e.target.checked
                              ? [...order, w]
                              : order.filter((i) => i !== w),
                          )
                        }
                      />
                      {widgetNames[w]}
                    </label>
                    <IconButton
                      label={`Move ${widgetNames[w]} up`}
                      disabled={!order.includes(w) || order.indexOf(w) === 0}
                      onClick={() => move(w, order.indexOf(w) - 1)}
                    >
                      <ArrowUp size={15} />
                    </IconButton>
                    <IconButton
                      label={`Move ${widgetNames[w]} down`}
                      disabled={
                        !order.includes(w) ||
                        order.indexOf(w) === order.length - 1
                      }
                      onClick={() => move(w, order.indexOf(w) + 1)}
                    >
                      <ArrowDown size={15} />
                    </IconButton>
                  </SortableItem>
                ))}
            </>
          )}
        </SortableList>
      </div>
      <div className="modal-actions">
        {order.length === 1 && (
          <span className="muted">Keep at least one section.</span>
        )}
        <Button tone="primary" icon={<Check size={16} />} onClick={onClose}>
          Done
        </Button>
      </div>
    </Modal>
  );
}
