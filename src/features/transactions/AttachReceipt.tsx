import {
  useAmountsHidden,
  displayMoney as money,
} from "../../lib/amountVisibility";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAction } from "../../lib/convex";
import { FileCheck2, Paperclip } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { txMerchant, useData, useTransactions } from "../../lib/data";
import { dateLabel } from "../../lib/format";
import {
  Button,
  Field,
  Modal,
  SearchBox,
  useTask,
} from "../../components/folio/ui";
import "./import.css";

const PAGE_SIZE = 30;
const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

// Shared with TransactionDrawer within the module boundary.
// eslint-disable-next-line react-refresh/only-export-components
export async function prepareReceiptUpload(file: File) {
  if (file.size > MAX_RECEIPT_BYTES)
    throw new Error("Choose a receipt up to 5 MB.");
  return {
    name: file.name,
    contentType: file.type,
    bytes: await file.arrayBuffer(),
  };
}

/**
 * Attaches a receipt to a transaction that already exists: choose the file,
 * find the purchase, and save. The transaction drawer is the place to manage
 * receipts afterwards, so the caller opens it once the upload finishes.
 */
export function AttachReceipt({
  onClose,
  onAttached,
}: {
  onClose: () => void;
  onAttached: (transactionId: Id<"transactions">) => void;
}) {
  useAmountsHidden();
  const data = useData();
  const upload = useAction(api.transactions.uploadAttachment);
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selected, setSelected] = useState<Id<"transactions"> | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const { busy, run } = useTask();
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search.trim());
      setLimit(PAGE_SIZE);
    }, 200);
    return () => clearTimeout(timer);
  }, [search]);
  const result = useTransactions({ search: debounced || undefined });
  const candidates = useMemo(
    () =>
      // Search results arrive by relevance; newest-first is easier to scan.
      result.results
        .filter((tx) => !tx.hidden && !tx.removedFromBank)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [result.results],
  );
  const visibleCandidates = useMemo(
    () => candidates.slice(0, limit),
    [candidates, limit],
  );
  const hasMoreLocal = limit < candidates.length;
  const canLoadMore =
    hasMoreLocal ||
    result.status === "CanLoadMore" ||
    result.status === "LoadingMore";
  useEffect(() => {
    if (selected && !visibleCandidates.some((tx) => tx._id === selected))
      setSelected(null);
  }, [visibleCandidates, selected]);
  function choose(next?: File) {
    if (!next) return;
    setFile(next);
  }
  async function save() {
    if (
      !file ||
      !selected ||
      !visibleCandidates.some((tx) => tx._id === selected)
    )
      return;
    const id = selected;
    const done = await run(async () => {
      await upload({
        transactionId: id,
        ...(await prepareReceiptUpload(file)),
      });
    }, "Receipt attached");
    if (done) {
      setFile(null);
      setSelected(null);
      setSearch("");
      onAttached(id);
    }
  }
  function label(tx: Doc<"transactions">) {
    return txMerchant(tx, data)?.name ?? tx.originalName;
  }
  return (
    <Modal
      open
      busy={busy}
      onClose={busy ? () => {} : onClose}
      title="Attach a receipt"
      description="Pick the file, then the transaction it belongs to."
    >
      <div className="transaction-import attach-receipt">
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          ref={fileInput}
          className="sr-only"
          aria-label="Choose receipt file"
          onChange={(event) => {
            choose(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <button
          className="attachment-dropzone"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
        >
          {file ? <FileCheck2 size={21} /> : <Paperclip size={21} />}
          <span>{file?.name ?? "Choose a receipt"}</span>
          <small>JPEG, PNG, WebP, or PDF · up to 5 MB</small>
        </button>
        <Field label="Transaction">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="Search by merchant, description, or note…"
          />
        </Field>
        <div
          className="attach-receipt-list"
          role="listbox"
          aria-label="Matching transactions"
        >
          {visibleCandidates.map((tx) => (
            <button
              key={tx._id}
              type="button"
              role="option"
              aria-selected={selected === tx._id}
              className={selected === tx._id ? "selected" : ""}
              disabled={busy}
              onClick={() => setSelected(tx._id)}
            >
              <span className="attach-receipt-date">
                {dateLabel(tx.date, { month: "short", day: "numeric" })}
              </span>
              <span className="attach-receipt-name">
                <strong>{label(tx)}</strong>
                <small>
                  {data.accounts.find((a) => a._id === tx.accountId)?.name}
                  {(tx.attachmentCount ?? 0) > 0
                    ? ` · ${tx.attachmentCount} attached`
                    : ""}
                </small>
              </span>
              <span className="attach-receipt-amount">
                {money(tx.amountCents)}
              </span>
            </button>
          ))}
          {!visibleCandidates.length && (
            <p className="import-hint">
              {result.status === "LoadingFirstPage" ||
              result.status === "LoadingMore"
                ? "Loading transactions…"
                : result.status === "CanLoadMore"
                  ? "No visible transactions in this batch."
                  : "No transactions match. Try a different search."}
            </p>
          )}
          {canLoadMore && (
            <Button
              tone="quiet"
              disabled={busy || result.status === "LoadingMore"}
              onClick={() => {
                setLimit((current) => current + PAGE_SIZE);
                if (!hasMoreLocal) result.loadMore(100);
              }}
            >
              {result.status === "LoadingMore"
                ? "Loading more…"
                : "Load more transactions"}
            </Button>
          )}
        </div>
        <div className="modal-actions">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            tone="primary"
            disabled={busy || !file || !selected}
            onClick={() => void save()}
          >
            {busy ? "Attaching…" : "Attach receipt"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
