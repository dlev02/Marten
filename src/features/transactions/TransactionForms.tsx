import { AmountInput } from "../../components/folio/AmountInput";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Banknote } from "lucide-react";
import { useMutation } from "../../lib/convex";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { accountOptions, merchantOptions, useData } from "../../lib/data";
import { localDate, parseMoney } from "../../lib/format";
import { useDirty } from "../../lib/useDirty";
import { DatePicker } from "../../components/folio/DatePicker";
import { CategoryPicker } from "../../components/folio/CategoryPicker";
import {
  Button,
  Field,
  InfoTip,
  Modal,
  Picker,
  Tabs,
  useTask,
} from "../../components/folio/ui";

const CASH_SENTINEL = "__cash__";

export function NewTransaction({
  open,
  initialAccount,
  onClose,
  onCreated,
}: {
  open: boolean;
  initialAccount?: string;
  onClose: () => void;
  onCreated: (id: Id<"transactions">) => void;
}) {
  const data = useData(),
    create = useMutation(api.transactions.create),
    createCash = useMutation(api.transactions.createCash),
    saveMerchant = useMutation(api.settings.saveMerchant),
    { run, busy } = useTask();
  const [kind, setKind] = useState<"expense" | "income" | "transfer">(
      "expense",
    ),
    [merchantId, setMerchantId] = useState(""),
    [newMerchant, setNewMerchant] = useState(""),
    [accountId, setAccountId] = useState(""),
    [categoryId, setCategoryId] = useState(""),
    [amount, setAmount] = useState(""),
    [date, setDate] = useState(localDate()),
    [notes, setNotes] = useState("");
  const openAccounts = useMemo(
    () => data.accounts.filter((a) => !a.closed),
    [data.accounts],
  );
  const existingCashAccount = useMemo(
    () =>
      openAccounts.find(
        (a) =>
          a.manual &&
          a.kind === "cash" &&
          a.subtype === "cash" &&
          a.name.trim().toLowerCase() === "cash",
      ) ??
      openAccounts.find(
        (a) => a.manual && a.kind === "cash" && a.subtype === "cash",
      ),
    [openAccounts],
  );
  const cashOptionValue = existingCashAccount?._id ?? CASH_SENTINEL;
  const accountChoices = useMemo(() => {
    const rest = accountOptions(data).filter(
      (o) => o.value !== existingCashAccount?._id,
    );
    return [
      {
        value: cashOptionValue,
        label: existingCashAccount?.name ?? "Cash",
        icon: <Banknote size={15} />,
        detail: existingCashAccount ? "Cash" : "Creates a Cash account",
      },
      ...rest,
    ];
  }, [cashOptionValue, data, existingCashAccount]);
  const wasOpen = useRef(false);
  const [openKey, setOpenKey] = useState(0);
  useEffect(() => {
    const opening = open && !wasOpen.current;
    wasOpen.current = open;
    if (opening) {
      const allConnected =
        !openAccounts.length || openAccounts.every((a) => !a.manual);
      const defaultAccount =
        initialAccount === "cash" || allConnected
          ? cashOptionValue
          : (initialAccount ||
              openAccounts.find((a) => a.manual)?._id ||
              openAccounts[0]?._id ||
              cashOptionValue);
      setKind("expense");
      setAccountId(defaultAccount);
      setCategoryId(
        data.categories.find(
          (c) =>
            c.enabled &&
            data.groups.find((g) => g._id === c.groupId)?.kind === "expense",
        )?._id ?? "",
      );
      setMerchantId("");
      setNewMerchant("");
      setAmount("");
      setNotes("");
      setDate(localDate());
      setOpenKey((k) => k + 1);
    }
  }, [
    open,
    initialAccount,
    cashOptionValue,
    openAccounts,
    data.categories,
    data.groups,
  ]);
  const dirty = useDirty(
    { kind, merchantId, newMerchant, accountId, categoryId, amount, date, notes },
    open,
    openKey,
  );
  const selectedAccount = openAccounts.find((a) => a._id === accountId);
  const syncedAccountSelected = !!selectedAccount && !selectedAccount.manual;
  const merchantValue = newMerchant ? "__draft__" : merchantId;
  async function resolveMerchant(): Promise<{
    id: Id<"merchants">;
    name: string;
  }> {
    if (merchantId && !newMerchant) {
      const existing = data.merchants.find((m) => m._id === merchantId);
      return {
        id: merchantId as Id<"merchants">,
        name: existing?.name ?? "Manual transaction",
      };
    }
    const trimmed = newMerchant.trim();
    const existing = data.merchants.find(
      (m) => m.name.trim().toLocaleLowerCase() === trimmed.toLocaleLowerCase(),
    );
    if (existing) {
      setMerchantId(existing._id);
      setNewMerchant("");
      return { id: existing._id, name: existing.name };
    }
    const createdId = await saveMerchant({ name: trimmed, color: "#668c85" });
    // Retain immediately so retrying after a validation failure won't duplicate it.
    setMerchantId(createdId);
    setNewMerchant("");
    return { id: createdId, name: trimmed };
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      const absolute = parseMoney(amount);
      if (absolute < 0)
        throw new Error(
          "Enter a positive amount, then choose expense or income.",
        );
      const resolvedMerchant = await resolveMerchant();
      const fields = {
        merchantId: resolvedMerchant.id,
        categoryId: categoryId as Id<"categories">,
        date,
        amountCents: kind === "income" ? -absolute : absolute,
        originalName: resolvedMerchant.name,
        notes,
        tagIds: [],
        reviewed: true,
        hidden: false,
        pending: false,
        splits: [],
      };
      const id =
        accountId === CASH_SENTINEL
          ? (await createCash(fields)).transactionId
          : await create({
              ...fields,
              accountId: accountId as Id<"accounts">,
            });
      onClose();
      onCreated(id);
    }, "Transaction added");
  }
  return (
    <Modal
      open={open}
      busy={busy}
      dirty={dirty}
      dirtyLabel="this transaction"
      onClose={onClose}
      title="Add transaction"
    >
      <form onSubmit={(e) => void submit(e)}>
        <Tabs
          pill
          value={kind}
          onChange={(k) => {
            const next = k as "expense" | "income" | "transfer";
            setKind(next);
            setCategoryId(
              data.categories.find(
                (c) =>
                  c.enabled &&
                  data.groups.find((g) => g._id === c.groupId)?.kind === next,
              )?._id ?? categoryId,
            );
          }}
          items={[
            { value: "expense", label: "Expense" },
            { value: "income", label: "Income" },
            { value: "transfer", label: "Transfer" },
          ]}
        />
        <div className="form-stack">
          <Field label="Merchant">
            <Picker
              label="New transaction merchant"
              value={merchantValue}
              options={[
                ...(newMerchant
                  ? [{ value: "__draft__", label: `${newMerchant} · new` }]
                  : []),
                ...merchantOptions(data),
              ]}
              onChange={(value) => {
                if (value === "__draft__") return;
                setNewMerchant("");
                setMerchantId(value);
              }}
              createLabel="Create merchant"
              onCreate={(search) => {
                setMerchantId("");
                setNewMerchant(search || "");
              }}
              placeholder="Select or type a merchant"
            />
            {!merchantId && (
              <input
                aria-label="New merchant name"
                value={newMerchant}
                onChange={(e) => setNewMerchant(e.target.value)}
                placeholder="Or enter a new merchant"
                required
              />
            )}
          </Field>
          <div className="form-grid">
            <label>
              Amount
              <AmountInput
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                inputMode="decimal"
                placeholder="0.00"
                required
              />
            </label>
            <label>
              Date
              <DatePicker
                label="Transaction date"
                value={date}
                onChange={setDate}
                required
              />
            </label>
          </div>
          <div className="field">
            <div className="field-label">
              <label>Account</label>
              <InfoTip
                label="About cash purchases"
                text="Cash purchases count in your spending. Keep ATM withdrawals as Transfer so the same money isn’t counted twice."
              />
            </div>
            <Picker
              label="New transaction account"
              value={accountId}
              options={accountChoices}
              onChange={setAccountId}
            />
            {syncedAccountSelected && (
              <small className="muted">
                {selectedAccount.institution} adds its own purchases
                automatically. Choose Cash if you paid with cash.
              </small>
            )}
          </div>
          <Field label="Category">
            <CategoryPicker
              label="New transaction category"
              value={categoryId}
              kind={kind}
              onChange={setCategoryId}
            />
          </Field>
          <label>
            Notes
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add a note (optional)"
              rows={3}
            />
          </label>
        </div>
        <div className="modal-actions">
          <Button type="button" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            tone="primary"
            disabled={
              busy ||
              !accountId ||
              !categoryId ||
              (!merchantId && !newMerchant.trim())
            }
          >
            Add transaction
          </Button>
        </div>
      </form>
    </Modal>
  );
}
export { ImportTransactions } from "./TransactionImport";
