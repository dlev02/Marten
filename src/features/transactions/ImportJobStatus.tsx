import type { Doc } from "../../../convex/_generated/dataModel";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "../../lib/convex";
import { api } from "../../../convex/_generated/api";
import { Button, Modal, useToast } from "../../components/folio/ui";

/** A job is shown while it reports progress; a silent one is treated as abandoned. */
export const staleAfter = 15 * 60_000;

/**
 * Follows a spreadsheet import that runs on the server. Shows a small progress
 * card anywhere in the app while rows are saving, then a one-time note with
 * the outcome, even if the import finished while this tab was closed.
 */
export function ImportJobStatus() {
  const job = useQuery(api.imports.latest, {});
  const acknowledge = useMutation(api.imports.acknowledge);
  const toast = useToast();
  const jobId = job?._id,
    status = job?.status,
    acknowledged = job?.acknowledged;
  useEffect(() => {
    if (!job || job.acknowledged) return;
    if (job.status === "done")
      toast(
        job.kind === "balances"
          ? `${job.updates.toLocaleString()} balance ${job.updates === 1 ? "update" : "updates"} imported for ${job.accounts.toLocaleString()} ${job.accounts === 1 ? "account" : "accounts"}.`
          : `${job.inserted.toLocaleString()} ${job.inserted === 1 ? "transaction" : "transactions"} imported${job.matched ? `, ${job.matched.toLocaleString()} updated` : ""}${job.skipped ? `, ${job.skipped.toLocaleString()} already saved` : ""}.`,
      );
    else if (job.status === "failed")
      toast(`Import stopped: ${job.error ?? "something went wrong."}`, true);
    else return;
    void acknowledge({ jobId: job._id });
    // Only a change of job or outcome should announce again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, status, acknowledged]);
  const [dismissed, dismiss] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const jobUpdatedAt = job?.updatedAt;
  const isActive = status === "queued" || status === "running";
  const needsUndoExpiry =
    !!job?.inserted &&
    !!job.undoState &&
    job.undoState !== "done" &&
    job.undoState !== "running" &&
    (status === "done" || status === "failed") &&
    dismissed !== jobId;
  const staleAt =
    jobUpdatedAt !== undefined ? jobUpdatedAt + staleAfter : undefined;
  const isStale = staleAt !== undefined && now >= staleAt;
  useEffect(() => {
    if (!jobId || staleAt === undefined) return;
    if (!isActive && !needsUndoExpiry) return;
    const remaining = staleAt - Date.now();
    if (remaining <= 0) {
      if (now < staleAt) setNow(Date.now());
      return;
    }
    const timer = setTimeout(() => setNow(Date.now()), remaining);
    return () => clearTimeout(timer);
  }, [jobId, staleAt, isActive, needsUndoExpiry, now]);
  if (
    job?.inserted &&
    job.undoState &&
    job.undoState !== "done" &&
    (status === "done" || status === "failed") &&
    dismissed !== jobId &&
    (job.undoState === "running" || !isStale)
  )
    return (
      <div className="import-job-status">
        <strong>{job.inserted.toLocaleString()} transactions imported</strong>
        <div>
          <UndoImport job={job} />
          <Button tone="quiet" onClick={() => dismiss(job._id)}>
            Dismiss
          </Button>
        </div>
      </div>
    );
  if (!job || !isActive || isStale) return null;
  const percent = Math.min(100, (job.processed / Math.max(1, job.total)) * 100);
  return (
    <div className="import-job-status" role="status" aria-live="polite">
      <div>
        <strong>
          Importing {job.kind === "balances" ? "balances" : "transactions"}…
        </strong>
        <span>
          {job.processed.toLocaleString()} of {job.total.toLocaleString()}
        </span>
      </div>
      <div className="import-progress-bar" aria-hidden="true">
        <i style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export function UndoImport({
  job,
}: {
  job: Omit<Doc<"importJobs">, "storageId">;
}) {
  const undo = useMutation(api.imports.undoImport);
  const [confirm, setConfirm] = useState(false);
  const [retry, setRetry] = useState(false);
  const toast = useToast();
  useEffect(() => {
    setRetry(false);
    if (job.undoState !== "running") return;
    const timer = setTimeout(() => setRetry(true), 61000);
    return () => clearTimeout(timer);
  }, [job.updatedAt, job.undoState]);
  if (!job.undoState || !job.inserted) return null;
  if (job.undoState === "done")
    return <span>{job.undone} imported transactions removed</span>;
  if (job.undoState === "running" && !retry)
    return <span>Undoing import… {job.undone ?? 0} removed</span>;
  return (
    <>
      <Button tone="danger" onClick={() => setConfirm(true)}>
        {retry ? "Resume undo" : "Undo this import"}
      </Button>
      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Undo this import?"
        description="This permanently deletes transactions created by this import, including their edits and receipts. Bank transactions, existing entries and updates to them, accounts and categories stay."
      >
        <div className="modal-actions">
          <Button onClick={() => setConfirm(false)}>Cancel</Button>
          <Button
            tone="danger"
            onClick={() =>
              void (async () => {
                setConfirm(false);
                try {
                  await undo({ jobId: job._id });
                } catch {
                  toast("Could not undo this import. Try again.", true);
                }
              })()
            }
          >
            Undo this import
          </Button>
        </div>
      </Modal>
    </>
  );
}
