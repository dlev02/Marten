import { AmountInput } from "../components/folio/AmountInput";
import {
  useAmountsHidden,
  displayMoney as money,
} from "../lib/amountVisibility";
import { CategoryIcon } from "../components/folio/CategoryIcon";
import { transactionDatePresets } from "../lib/dateRanges";
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMutation, useQuery } from "../lib/convex";
import { LayoutSample } from "./transactions/LayoutSample";
import { useSearchParams } from "react-router-dom";
import * as Popover from "@radix-ui/react-popover";
import {
  ArrowDownUp,
  CheckCircle2,
  ChevronRight,
  Columns3,
  Download,
  Filter,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Plus,
  Receipt,
  Repeat2,
  Upload,
  X,
} from "lucide-react";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import {
  matchesRecurringSchedule,
  recurringName,
} from "../../convex/lib/recurring";
import {
  accountOptions,
  categoryOptions,
  useData,
  useTransactions,
} from "../lib/data";
import { type TransactionFilters } from "../../convex/lib/transactionFilters";
import { csv, dateLabel, download } from "../lib/format";
import { lookups } from "../lib/lookups";
import {
  Avatar,
  Button,
  Empty,
  IconButton,
  Loading,
  Panel,
  Picker,
  SearchBox,
  Tabs,
  useTask,
  useToast,
} from "../components/folio/ui";
import { PageHeader } from "../components/folio/PageHeader";
import { Select } from "../components/folio/Select";
import { DateRangeButton } from "../components/folio/DateRangeButton";
import { CategoryPicker } from "../components/folio/CategoryPicker";
import { TransactionDrawer } from "./transactions/TransactionDrawer";
import {
  NewTransaction,
  ImportTransactions,
} from "./transactions/TransactionForms";
import { BulkTransactions } from "./transactions/BulkTransactions";
import { AttachReceipt } from "./transactions/AttachReceipt";
const ROW_BATCH = 150;
/** Dollar filter text as integer cents; blank or invalid entries apply no bound. */
function amountCents(text: string) {
  const value = Number(text);
  return text.trim() && Number.isFinite(value)
    ? Math.round(value * 100)
    : undefined;
}
export function Transactions() {
  const hideAmounts = useAmountsHidden();
  const data = useData(),
    [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("search") ?? ""),
    [debounced, setDebounced] = useState(search);
  const [from, setFrom] = useState(params.get("from") ?? ""),
    [to, setTo] = useState(params.get("to") ?? ""),
    [tab, setTab] = useState(
      params.get("tab") === "receipts" ? "receipts" : "all",
    ),
    [category, setCategory] = useState(params.get("category") ?? ""),
    [tag, setTag] = useState(params.get("tag") ?? ""),
    [review, setReview] = useState<"all" | "reviewed" | "unreviewed">("all"),
    [visibility, setVisibility] = useState<"all" | "visible" | "hidden">("all"),
    [source, setSource] = useState("all"),
    [sort, setSort] = useState("newest"),
    [minimum, setMinimum] = useState(""),
    [maximum, setMaximum] = useState(""),
    [debouncedMinimum, setDebouncedMinimum] = useState(""),
    [debouncedMaximum, setDebouncedMaximum] = useState("");
  const [account, setAccount] = useState(params.get("account") ?? ""),
    [merchant, setMerchant] = useState(params.get("merchant") ?? "");
  const [selected, setSelected] = useState<string | null>(
      params.get("transaction"),
    ),
    [add, setAdd] = useState(
      params.get("new") === "cash" || params.get("new") === "1",
    ),
    [addAccount, setAddAccount] = useState<string | undefined>(
      params.get("new") === "cash" ? "cash" : undefined,
    ),
    [importOpen, setImportOpen] = useState(params.get("import") === "true"),
    [attachOpen, setAttachOpen] = useState(false),
    [selecting, setSelecting] = useState(false),
    [bulkOpen, setBulkOpen] = useState(false),
    [checked, setChecked] = useState<Set<Id<"transactions">>>(new Set());
  const [columns, setColumns] = useState({
      category: true,
      account: true,
      notes: true,
      tags: false,
    }),
    [showSummary, setShowSummary] = useState(false);
  const bulk = useMutation(api.transactions.bulkUpdate),
    { busy, run } = useTask(),
    toast = useToast();
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedMinimum(minimum);
      setDebouncedMaximum(maximum);
    }, 250);
    return () => clearTimeout(timer);
  }, [minimum, maximum]);
  const requestedTransaction = params.get("transaction");
  const requestedSearch = params.get("search") ?? "";
  const requestedMerchant = params.get("merchant") ?? "";
  const requestedAccount = params.get("account") ?? "";
  const requestedCategory = params.get("category") ?? "";
  const requestedTag = params.get("tag") ?? "";
  const requestedFrom = params.get("from") ?? "";
  const requestedTo = params.get("to") ?? "";
  const requestedTab = params.get("tab") === "receipts" ? "receipts" : "all";
  const requestedImport = params.get("import") === "true";
  const requestedNew = params.get("new");
  useEffect(() => {
    if (requestedNew === "cash" || requestedNew === "1") {
      setAddAccount(requestedNew === "cash" ? "cash" : undefined);
      setAdd(true);
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.delete("new");
          return next;
        },
        { replace: true },
      );
    }
  }, [requestedNew, setParams]);
  useEffect(() => {
    setSelected(requestedTransaction);
  }, [requestedTransaction]);
  useEffect(() => {
    setSearch(requestedSearch);
  }, [requestedSearch]);
  useEffect(() => {
    setMerchant(requestedMerchant);
  }, [requestedMerchant]);
  useEffect(() => {
    setAccount(requestedAccount);
  }, [requestedAccount]);
  useEffect(() => {
    setCategory(requestedCategory);
  }, [requestedCategory]);
  useEffect(() => {
    setTag(requestedTag);
  }, [requestedTag]);
  useEffect(() => {
    setFrom(requestedFrom);
  }, [requestedFrom]);
  useEffect(() => {
    setTo(requestedTo);
  }, [requestedTo]);
  useEffect(() => {
    setTab(requestedTab);
  }, [requestedTab]);
  useEffect(() => {
    if (requestedImport) setImportOpen(true);
  }, [requestedImport]);
  // Date-ordered lists and all page filters run on the server one page at a
  // time; only amount sorts and full CSV exports load the entire range.
  const [exportPending, setExportPending] = useState(false);
  const filterArgs = useMemo<TransactionFilters>(
    () => ({
      receipts: tab === "receipts" || undefined,
      categoryId: (category || undefined) as Id<"categories"> | undefined,
      tagId: (tag || undefined) as Id<"tags"> | undefined,
      review: review === "all" ? undefined : review,
      visibility: visibility === "all" ? undefined : visibility,
      source: source === "all" ? undefined : source,
      minCents: amountCents(debouncedMinimum),
      maxCents: amountCents(debouncedMaximum),
    }),
    [
      tab,
      category,
      tag,
      review,
      visibility,
      source,
      debouncedMinimum,
      debouncedMaximum,
    ],
  );
  const hasActiveFilter = Object.values(filterArgs).some(
    (value) => value !== undefined,
  );
  const needsEveryRow =
    sort === "largest" || sort === "smallest" || exportPending;
  const rangeArgs = {
    from: from || undefined,
    to: to || undefined,
    search: debounced || undefined,
    accountId: (account || undefined) as Id<"accounts"> | undefined,
    merchantId: (merchant || undefined) as Id<"merchants"> | undefined,
  };
  const result = useTransactions(
    {
      ...rangeArgs,
      ...filterArgs,
      sort: sort === "oldest" ? "oldest" : "newest",
    },
    needsEveryRow,
  );
  const summary = useQuery(
    api.transactions.summary,
    showSummary ? { ...rangeArgs, ...filterArgs } : "skip",
  );
  const { status: listStatus, loadMore } = result;
  const loadMoreSentinel = useRef<HTMLDivElement>(null);
  const transactions = useMemo(
    () =>
      [...result.results].sort((a, b) =>
        sort === "oldest"
          ? a.date.localeCompare(b.date)
          : sort === "largest"
            ? b.amountCents - a.amountCents
            : sort === "smallest"
              ? a.amountCents - b.amountCents
              : b.date.localeCompare(a.date),
      ),
    [result.results, sort],
  );
  const selectedTransactions = useMemo(
    () => transactions.filter((tx) => checked.has(tx._id)),
    [transactions, checked],
  );
  // Sparse server-filtered pages scan up to 2,000 rows per call; advance until
  // at least a screenful of matches arrives so rare filters do not look empty.
  const needsFill =
    !needsEveryRow &&
    (hasActiveFilter || !!debounced) &&
    transactions.length < 40 &&
    listStatus === "CanLoadMore";
  useEffect(() => {
    if (needsFill) loadMore(200);
  }, [needsFill, loadMore]);
  const recurringByMerchant = useMemo(() => {
    const map = new Map<Id<"merchants">, Doc<"recurring">[]>();
    for (const schedule of data.recurring) {
      if (!schedule.active) continue;
      const list = map.get(schedule.merchantId);
      if (list) list.push(schedule);
      else map.set(schedule.merchantId, [schedule]);
    }
    return map;
  }, [data.recurring]);
  // Render rows in batches as you scroll; a filter or sort that loads the
  // whole history would otherwise mount thousands of rows at once.
  const [renderLimit, setRenderLimit] = useState(ROW_BATCH);
  useEffect(
    () => setRenderLimit(ROW_BATCH),
    [
      filterArgs,
      sort,
      rangeArgs.from,
      rangeArgs.to,
      debounced,
      account,
      merchant,
    ],
  );
  const rendered = transactions.slice(0, renderLimit);
  const moreToRender = renderLimit < transactions.length;
  const byId = lookups(data);
  useEffect(() => {
    const node = loadMoreSentinel.current;
    if (!node || (!moreToRender && listStatus !== "CanLoadMore")) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        if (moreToRender) setRenderLimit((limit) => limit + ROW_BATCH);
        else loadMore(200);
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [moreToRender, listStatus, loadMore]);
  const selectedIndex = transactions.findIndex((t) => t._id === selected),
    filters = [
      category,
      tag,
      review !== "all",
      visibility !== "all",
      source !== "all",
      account,
      merchant,
      minimum,
      maximum,
    ].filter(Boolean).length;
  const openTx = useCallback(
    (id: string | null) => {
      setSelected(id);
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (id) next.set("transaction", id);
          else next.delete("transaction");
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  const toggle = useCallback(
    (id: Id<"transactions">) => {
      setChecked((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else if (next.size < 100) next.add(id);
        else toast("Select up to 100 transactions at a time.", true);
        return next;
      });
    },
    [toast],
  );
  useEffect(() => {
    if (exportPending && result.status === "Exhausted") {
      setExportPending(false);
      exportRows();
    }
    // Export runs once when pagination exhausts, using the current rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exportPending, result.status]);
  function exportRows() {
    download(
      "marten-transactions.csv",
      csv([
        [
          "Date",
          "Merchant",
          "Category",
          "Account",
          "Amount",
          "Notes",
          "Tags",
          "Pending",
          "Hidden",
          "Reviewed",
        ],
        ...transactions.map((t) => [
          t.date,
          (t.merchantId ? byId.merchants.get(t.merchantId)?.name : undefined) ??
            t.originalName,
          (t.categoryId ? byId.categories.get(t.categoryId)?.name : undefined) ??
            "",
          byId.accounts.get(t.accountId)?.name ?? "",
          (t.amountCents / 100).toFixed(2),
          t.notes,
          t.tagIds
            .map((id) => byId.tags.get(id)?.name ?? "")
            .join("; "),
          String(t.pending),
          String(t.hidden),
          String(t.reviewed),
        ]),
      ]),
    );
    toast("Transactions exported");
  }
  function clearFilters() {
    setCategory("");
    setTag("");
    setReview("all");
    setVisibility("all");
    setSource("all");
    setMinimum("");
    setMaximum("");
    setDebouncedMinimum("");
    setDebouncedMaximum("");
    setAccount("");
    setMerchant("");
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("category");
        next.delete("tag");
        next.delete("account");
        next.delete("merchant");
        return next;
      },
      { replace: true },
    );
  }
  const allChecked =
    transactions.length > 0 &&
    transactions.slice(0, 100).every((t) => checked.has(t._id));
  return (
    <>
      <PageHeader title="Transactions">
        <Button icon={<Upload size={16} />} onClick={() => setImportOpen(true)}>
          Import
        </Button>
      </PageHeader>
      <div className="transaction-toolbar">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { value: "all", label: "All" },
            { value: "receipts", label: "Receipts" },
          ]}
        />
        <div className="toolbar-spacer" />
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder="Search transactions…"
        />
        <DateRangeButton
          from={from}
          to={to}
          presets={transactionDatePresets()}
          onChange={(nextFrom, nextTo) => {
            setFrom(nextFrom);
            setTo(nextTo);
          }}
        />
        <Popover.Root>
          <Popover.Trigger asChild>
            <Button
              icon={<Filter size={16} />}
              className={filters ? "filter-active" : ""}
            >
              Filters
              {filters > 0 && <span className="count-badge">{filters}</span>}
            </Button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              className="filter-popover"
              align="end"
              sideOffset={8}
            >
              <h3>Filter transactions</h3>
              <label>
                Category
                <Picker
                  label="Filter category"
                  value={category}
                  onChange={setCategory}
                  options={[
                    { value: "", label: "All categories" },
                    ...categoryOptions(data),
                  ]}
                />
              </label>
              <label>
                Account
                <Picker
                  label="Filter account"
                  value={account}
                  onChange={setAccount}
                  options={[
                    { value: "", label: "All accounts" },
                    ...accountOptions(data),
                  ]}
                />
              </label>
              <label>
                Tag
                <Picker
                  label="Filter tag"
                  value={tag}
                  onChange={setTag}
                  options={[
                    { value: "", label: "All tags" },
                    ...data.tags.map((t) => ({ value: t._id, label: t.name })),
                  ]}
                />
              </label>
              <label>
                Review status
                <Select
                  value={review}
                  onValueChange={(value) =>
                    setReview(value as "all" | "reviewed" | "unreviewed")
                  }
                  aria-label="Review status"
                  options={[
                    { value: "all", label: "Any status" },
                    { value: "unreviewed", label: "Needs review" },
                    { value: "reviewed", label: "Reviewed" },
                  ]}
                />
              </label>
              <label>
                Source
                <Select
                  value={source}
                  onValueChange={(value) => {
                    setSource(value);
                    setChecked(new Set());
                  }}
                  aria-label="Transaction source"
                  options={[
                    { value: "all", label: "All sources" },
                    { value: "csv", label: "Spreadsheet imports" },
                    { value: "plaid", label: "Plaid" },
                    { value: "simplefin", label: "SimpleFIN" },
                    { value: "lunchflow", label: "Lunch Flow" },
                    { value: "manual", label: "Entered manually" },
                  ]}
                />
              </label>
              {source !== "all" && (
                <p className="import-hint">
                  This filters the list only. To exclude overlapping entries
                  from reports, select them and choose Hide in bulk edit. You
                  can show them again later.
                </p>
              )}
              <label>
                Visibility
                <Select
                  value={visibility}
                  onValueChange={(value) =>
                    setVisibility(value as "all" | "visible" | "hidden")
                  }
                  aria-label="Transaction visibility"
                  options={[
                    { value: "all", label: "All transactions" },
                    { value: "visible", label: "Visible" },
                    { value: "hidden", label: "Hidden" },
                  ]}
                />
              </label>
              <div className="form-grid">
                <label>
                  Min amount
                  <AmountInput
                    type="text"
                    inputMode="decimal"
                    value={minimum}
                    onChange={(e) => {
                      if (/^-?\d*(?:\.\d{0,2})?$/.test(e.target.value))
                        setMinimum(e.target.value);
                    }}
                    placeholder="No minimum"
                  />
                </label>
                <label>
                  Max amount
                  <AmountInput
                    type="text"
                    inputMode="decimal"
                    value={maximum}
                    onChange={(e) => {
                      if (/^-?\d*(?:\.\d{0,2})?$/.test(e.target.value))
                        setMaximum(e.target.value);
                    }}
                    placeholder="No maximum"
                  />
                </label>
              </div>
              <Button tone="quiet" onClick={clearFilters}>
                Clear filters
              </Button>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        <Button
          tone="primary"
          icon={<Plus size={16} />}
          onClick={() => {
            setAddAccount(undefined);
            setAdd(true);
          }}
        >
          Add transaction
        </Button>
      </div>
      {(merchant || account) && (
        <div className="active-filters">
          {merchant && (
            <button
              onClick={() => {
                setMerchant("");
                setParams(
                  (prev) => {
                    const next = new URLSearchParams(prev);
                    next.delete("merchant");
                    return next;
                  },
                  { replace: true },
                );
              }}
            >
              {data.merchants.find((m) => m._id === merchant)?.name}
              <X size={13} />
            </button>
          )}
          {account && (
            <button
              onClick={() => {
                setAccount("");
                setParams(
                  (prev) => {
                    const next = new URLSearchParams(prev);
                    next.delete("account");
                    return next;
                  },
                  { replace: true },
                );
              }}
            >
              {data.accounts.find((a) => a._id === account)?.name}
              <X size={13} />
            </button>
          )}
        </div>
      )}
      <Panel
        className={`transactions-panel ${selecting ? "is-selecting" : ""}`}
      >
        <div className="transaction-list-header">
          <div>
            <h2>
              {selecting
                ? `${selectedTransactions.length} selected`
                : "All transactions"}
            </h2>
            <small className="muted">
              {selecting ? (
                "Select up to 100 transactions"
              ) : (
                <>
                  {result.status === "Exhausted"
                    ? `${transactions.length.toLocaleString()} transactions`
                    : needsEveryRow || needsFill
                      ? `${transactions.length.toLocaleString()} transactions · loading more…`
                      : `${sort === "oldest" ? "Oldest" : "Newest"} ${transactions.length.toLocaleString()} transactions · scroll for more`}
                </>
              )}
            </small>
          </div>
          <div className="table-tools">
            <div
              className={`table-tools-mode ${!selecting ? "inactive" : ""}`}
              aria-hidden={!selecting}
            >
              <Button
                disabled={busy || !selectedTransactions.length || !selecting}
                onClick={() => setBulkOpen(true)}
              >
                Edit selected
              </Button>
              <Button
                disabled={busy || !selectedTransactions.length}
                icon={<CheckCircle2 size={15} />}
                onClick={() =>
                  void run(
                    () =>
                      bulk({
                        ids: selectedTransactions.map((tx) => tx._id),
                        patch: { reviewed: true },
                      }),
                    "Transactions reviewed",
                  )
                }
              >
                Review
              </Button>
              <Button
                tone="quiet"
                onClick={() => {
                  setSelecting(false);
                  setChecked(new Set());
                }}
              >
                Done
              </Button>
            </div>
            <div
              className={`table-tools-mode ${selecting ? "inactive" : ""}`}
              aria-hidden={selecting}
            >
              <Button onClick={() => setSelecting(true)}>Edit multiple</Button>
              <Select
                className="select-wrapper transaction-sort"
                icon={<ArrowDownUp size={15} />}
                value={sort}
                onValueChange={setSort}
                aria-label="Sort transactions"
                options={[
                  { value: "newest", label: "Newest first" },
                  { value: "oldest", label: "Oldest first" },
                  { value: "largest", label: "Amount: high to low" },
                  { value: "smallest", label: "Amount: low to high" },
                ]}
              />
              <Popover.Root>
                <Popover.Trigger asChild>
                  <Button
                    icon={<Columns3 size={15} />}
                    className="transaction-columns"
                  >
                    Columns
                  </Button>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content
                    className="small-menu"
                    align="end"
                    sideOffset={6}
                  >
                    {Object.entries(columns).map(([key, value]) => (
                      <label key={key}>
                        <input
                          type="checkbox"
                          checked={value}
                          onChange={(e) =>
                            setColumns((c) => ({
                              ...c,
                              [key]: e.target.checked,
                            }))
                          }
                        />
                        {key[0].toUpperCase() + key.slice(1)}
                      </label>
                    ))}
                    <label>
                      <input
                        type="checkbox"
                        checked={showSummary}
                        onChange={(e) => setShowSummary(e.target.checked)}
                      />
                      Summary
                    </label>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
              <Popover.Root>
                <Popover.Trigger asChild>
                  <IconButton label="Transaction tools" tooltip={false}>
                    <MoreHorizontal size={19} />
                  </IconButton>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content
                    className="small-menu"
                    align="end"
                    sideOffset={6}
                  >
                    <button
                      onClick={() => {
                        if (result.status === "Exhausted") exportRows();
                        else {
                          setExportPending(true);
                          toast("Gathering every transaction for the export…");
                        }
                      }}
                    >
                      <Download size={16} />
                      Export CSV
                    </button>
                    <button onClick={() => setAttachOpen(true)}>
                      <Paperclip size={16} />
                      Attach a receipt
                    </button>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            </div>
          </div>
        </div>
        {showSummary && (
          <div className="transaction-summary" aria-live="polite">
            <span>
              {summary && !summary.complete
                ? `Total of the newest ${summary.count.toLocaleString()}`
                : "Filtered total"}
            </span>
            <strong>{summary ? money(summary.totalCents) : "…"}</strong>
            <span>
              {summary
                ? `${summary.count.toLocaleString()} transactions · ${summary.unreviewed.toLocaleString()} need review`
                : ""}
            </span>
          </div>
        )}
        {result.status === "LoadingFirstPage" ||
        (!transactions.length &&
          (needsFill || result.status === "LoadingMore")) ? (
          <Loading />
        ) : transactions.length ? (
          <div className="table-scroll">
            <table
              className="transactions-table"
              style={{
                minWidth:
                  370 +
                  Number(columns.category) * 190 +
                  Number(columns.account) * 210 +
                  Number(columns.tags) * 150,
              }}
            >
              <colgroup>
                <col />
                {columns.category && <col style={{ width: "25%" }} />}
                {columns.account && <col style={{ width: "25%" }} />}
                {columns.tags && <col style={{ width: 150 }} />}
                <col style={{ width: 124 }} />
                <col style={{ width: 28 }} />
              </colgroup>
              <thead>
                <tr>
                  <th className="merchant-heading">
                    {selecting && (
                      <input
                        type="checkbox"
                        aria-label="Select first 100 transactions"
                        checked={allChecked}
                        onChange={() =>
                          setChecked(
                            allChecked
                              ? new Set()
                              : new Set(
                                  transactions.slice(0, 100).map((t) => t._id),
                                ),
                          )
                        }
                      />
                    )}
                    <span>Merchant</span>
                  </th>
                  {columns.category && <th>Category</th>}
                  {columns.account && <th>Account</th>}
                  {columns.tags && <th>Tags</th>}
                  <th className="amount">Amount</th>
                  <th className="end-cell" />
                </tr>
              </thead>
              <tbody>
                {rendered.map((tx, index) => {
                  const dayStart =
                    index === 0 || transactions[index - 1].date !== tx.date;
                  return (
                    <Fragment key={tx._id}>
                      {dayStart && (sort === "newest" || sort === "oldest") && (
                        <tr className="date-group">
                          <td
                            colSpan={
                              2 +
                              Number(columns.category) +
                              Number(columns.account) +
                              Number(columns.tags)
                            }
                          >
                            {dateLabel(tx.date, {
                              weekday: "long",
                              month: "long",
                              day: "numeric",
                              year: "numeric",
                            })}
                          </td>
                          <td />
                        </tr>
                      )}
                      <TransactionRow
                        tx={tx}
                        merchant={
                          tx.merchantId
                            ? byId.merchants.get(tx.merchantId)
                            : undefined
                        }
                        category={
                          tx.categoryId
                            ? byId.categories.get(tx.categoryId)
                            : undefined
                        }
                        account={byId.accounts.get(tx.accountId)}
                        tagsById={byId.tags}
                        merchantRecurring={recurringByMerchant.get(
                          tx.merchantId,
                        )}
                        columns={columns}
                        showDate={sort !== "newest" && sort !== "oldest"}
                        selected={tx._id === selected}
                        selecting={selecting}
                        isChecked={checked.has(tx._id)}
                        hideAmounts={hideAmounts}
                        onToggle={toggle}
                        onOpen={openTx}
                      />
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            icon={<Receipt size={25} />}
            title="No transactions found"
            description={
              search || filters
                ? "Try changing your search or filters."
                : tab === "receipts"
                  ? "Attach a receipt to a transaction and it will appear here."
                  : "Connect an account or add your first transaction."
            }
            action={
              search || filters ? (
                <Button
                  onClick={() => {
                    setSearch("");
                    setDebounced("");
                    clearFilters();
                  }}
                >
                  Clear search and filters
                </Button>
              ) : tab === "receipts" ? (
                <Button
                  icon={<Paperclip size={16} />}
                  onClick={() => setAttachOpen(true)}
                >
                  Attach receipt
                </Button>
              ) : (
                <Button
                  icon={<Upload size={16} />}
                  onClick={() => setImportOpen(true)}
                >
                  Import a spreadsheet
                </Button>
              )
            }
          />
        )}
        {(moreToRender ||
          (result.status !== "Exhausted" &&
            result.status !== "LoadingFirstPage")) && (
          <div className="table-loading" ref={loadMoreSentinel}>
            <span className="loading-dot" />
            Loading more transactions…
          </div>
        )}
      </Panel>
      {bulkOpen && (
        <BulkTransactions
          transactions={selectedTransactions}
          onClose={() => setBulkOpen(false)}
          onSaved={() => {
            setBulkOpen(false);
            setChecked(new Set());
            setSelecting(false);
          }}
        />
      )}
      <TransactionDrawer
        id={selected as Id<"transactions"> | null}
        onClose={() => openTx(null)}
        previous={
          selectedIndex > 0
            ? () => openTx(transactions[selectedIndex - 1]._id)
            : undefined
        }
        next={
          selectedIndex >= 0 && selectedIndex < transactions.length - 1
            ? () => openTx(transactions[selectedIndex + 1]._id)
            : undefined
        }
      />
      <NewTransaction
        open={add}
        initialAccount={addAccount}
        onClose={() => {
          setAdd(false);
          setAddAccount(undefined);
        }}
        onCreated={(id) => openTx(id)}
      />
      {attachOpen && (
        <AttachReceipt
          onClose={() => setAttachOpen(false)}
          onAttached={(id) => {
            setAttachOpen(false);
            setSelected(id);
          }}
        />
      )}
      {params.get("import") === "sample" && (
        <LayoutSample
          onClose={() => {
            const next = new URLSearchParams(params);
            next.delete("import");
            setParams(next, { replace: true });
          }}
        />
      )}
      <ImportTransactions
        open={importOpen && params.get("import") !== "sample"}
        onClose={() => {
          setImportOpen(false);
          if (params.has("import")) {
            const next = new URLSearchParams(params);
            next.delete("import");
            setParams(next, { replace: true });
          }
        }}
      />
    </>
  );
}
const TransactionRow = memo(function TransactionRow({
  tx,
  merchant,
  category,
  account,
  tagsById,
  merchantRecurring,
  columns,
  showDate,
  selected,
  selecting,
  isChecked,
  hideAmounts: _hideAmounts,
  onToggle,
  onOpen,
}: {
  tx: Doc<"transactions">;
  merchant?: ReturnType<typeof useData>["merchants"][number];
  category?: Doc<"categories">;
  account?: Doc<"accounts">;
  tagsById: Map<string, Doc<"tags">>;
  merchantRecurring?: Doc<"recurring">[];
  columns: { category: boolean; account: boolean; notes: boolean; tags: boolean };
  showDate: boolean;
  selected: boolean;
  selecting: boolean;
  isChecked: boolean;
  hideAmounts: boolean;
  onToggle: (id: Id<"transactions">) => void;
  onOpen: (id: string | null) => void;
}) {
  const matches = useMemo(
    () =>
      merchantRecurring?.length
        ? merchantRecurring.filter((schedule) =>
            matchesRecurringSchedule(schedule, tx),
          )
        : [],
    [merchantRecurring, tx],
  );
  return (
    <tr
      className={`${selected ? "selected " : ""}${tx.hidden ? "hidden-transaction" : ""}`}
      onClick={() => (selecting ? onToggle(tx._id) : onOpen(tx._id))}
    >
      <td className="merchant-table-cell">
        {selecting && (
          <input
            type="checkbox"
            aria-label={`Select ${merchant?.name ?? tx.originalName}`}
            checked={isChecked}
            onClick={(e) => e.stopPropagation()}
            onChange={() => onToggle(tx._id)}
          />
        )}
        <button type="button" className="merchant-cell">
          <Avatar
            name={merchant?.name ?? tx.originalName}
            logo={merchant?.resolvedLogoUrl}
            color={merchant?.color}
          />
          <span>
            <strong>{merchant?.name ?? tx.originalName}</strong>
            {matches.length > 0 && (
              <small
                className="transaction-recurring-label"
                title="Matches schedule details; payment status is managed in Recurring"
              >
                <Repeat2 size={12} />
                {matches.length === 1
                  ? recurringName(matches[0], merchant?.name)
                  : `${matches.length} schedule matches`}
              </small>
            )}
            {showDate && <small>{dateLabel(tx.date)}</small>}
          </span>
          {!tx.reviewed && <span className="review-dot" title="Needs review" />}
          {columns.notes && tx.notes && (
            <MessageSquare size={14} className="muted" />
          )}
          {(tx.attachmentCount ?? 0) > 0 && (
            <Receipt size={14} className="muted" />
          )}
        </button>
      </td>
      {columns.category && (
        <td onClick={(e) => e.stopPropagation()}>
          <InlineCategory
            transaction={tx}
            label={`${tx.splits.length ? "Split · " : ""}${category?.name ?? "Uncategorized"}`}
          />
        </td>
      )}
      {columns.account && (
        <td>
          <span className="account-cell" title={account?.name}>
            <Avatar
              name={account?.institution ?? "Account"}
              logo={account?.logoUrl}
              size="small"
            />
            <span className="account-label">{account?.name}</span>
          </span>
        </td>
      )}
      {columns.tags && (
        <td>
          <div className="tag-cell">
            {tx.tagIds.map((id) => {
              const tag = tagsById.get(id);
              return (
                tag && (
                  <span
                    key={id}
                    className="tag-chip"
                    style={{ background: tag.color + "25" }}
                  >
                    {tag.name}
                  </span>
                )
              );
            })}
          </div>
        </td>
      )}
      <td className={`amount ${tx.amountCents < 0 ? "positive" : ""}`}>
        {tx.pending && (
          <span className="pending-badge" title="Pending">
            P
          </span>
        )}
        {tx.amountCents < 0 ? "+" : ""}
        {money(Math.abs(tx.amountCents), true, account?.currency ?? "USD")}
      </td>
      <td className="end-cell">
        <ChevronRight size={16} />
      </td>
    </tr>
  );
});
function InlineCategory({
  transaction,
  label,
}: {
  transaction: Doc<"transactions">;
  label: string;
}) {
  const data = useData(),
    update = useMutation(api.transactions.update),
    { run } = useTask();
  const byId = lookups(data);
  const c = transaction.categoryId
    ? byId.categories.get(transaction.categoryId)
    : undefined;
  const currentGroup = c ? byId.groups.get(c.groupId) : undefined;
  const kind =
    currentGroup?.kind ?? (transaction.amountCents < 0 ? "income" : "expense");
  return transaction.splits.length ? (
    <span className="split-category">
      <CategoryIcon emoji={c?.emoji} /> {label}
    </span>
  ) : (
    <CategoryPicker
      label={`Category for ${(transaction.merchantId && byId.merchants.get(transaction.merchantId)?.name) || "transaction"}`}
      className="inline-picker"
      value={transaction.categoryId}
      kind={kind}
      onChange={(id) =>
        void run(() =>
          update({
            id: transaction._id,
            patch: { categoryId: id as Id<"categories"> },
          }),
        )
      }
    />
  );
}
