import { Link } from "react-router-dom";
import { Link2, Loader2, Unplug } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import type { Doc } from "../../../convex/_generated/dataModel";
import {
  providerName,
  type BankProvider,
} from "../../../convex/lib/bankProviders";
import {
  useAmountsHidden,
  displayMoney as money,
} from "../../lib/amountVisibility";
import { useMutation } from "../../lib/convex";
import { accountNetWorth, useData } from "../../lib/data";
import { dateLabel } from "../../lib/format";
import { Button, Modal, useTask } from "../../components/folio/ui";

/** Confirms turning one connected account into a manual one. */
export function StopSyncing({
  account,
  onClose,
  onLeave,
}: {
  account: Doc<"accounts">;
  onClose: () => void;
  onLeave: () => void;
}) {
  useAmountsHidden();
  const data = useData(),
    detach = useMutation(api.workspace.detachAccount),
    { busy, run } = useTask();
  const last = !data.accounts.some(
    (row) =>
      row._id !== account._id &&
      !row.manual &&
      !row.closed &&
      !row.mergeState &&
      (account.itemId
        ? row.itemId === account.itemId
        : row.simplefinConnectionId === account.simplefinConnectionId),
  );
  const title = `Stop syncing ${account.name}?`;
  // Once stopped, the account is manual and has no connection to be last on.
  if (last && account.itemId && !busy)
    return (
      <Modal open onClose={onClose} title={title}>
        <div className="disconnect-confirm">
          <p>
            This is the last syncing account at {account.institution}.
            Disconnect the bank to stop syncing it. Your saved history stays.
          </p>
          <div className="account-form-footer">
            <Button onClick={onClose}>Cancel</Button>
            <Link
              className="f-button primary"
              to="/settings/institutions"
              onClick={onLeave}
            >
              Open Institutions
            </Link>
          </div>
        </div>
      </Modal>
    );
  const source = account.simplefinConnectionId
    ? providerName((account.bankProvider ?? "simplefin") as BankProvider)
    : account.institution;
  async function stop() {
    const stopped = await run(async () => {
      while (!(await detach({ accountId: account._id })).done);
    }, `${account.name} stopped syncing`);
    if (stopped) onClose();
  }
  return (
    <Modal open busy={busy} onClose={onClose} title={title}>
      <div className="disconnect-confirm">
        <p>
          Marten keeps this account, its balance, and its history, and you can
          update it manually.{" "}
          {last
            ? `It is the last account from ${source}, so daily imports stop too.`
            : `Other accounts from ${source} keep syncing.`}
        </p>
        {!account.excludeNetWorth && (
          <p>
            Its {money(Math.abs(accountNetWorth(account)))} balance still counts
            in net worth.
          </p>
        )}
        <p>Access you gave {source} doesn’t change.</p>
        <div className="account-form-footer">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            tone="danger"
            onClick={() => void stop()}
            disabled={busy}
            icon={
              busy ? (
                <Loader2 size={16} className="spin" />
              ) : (
                <Unplug size={16} />
              )
            }
          >
            {busy ? "Stopping…" : "Stop syncing"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** Confirms reconnecting a stopped account to the bank link it came from. */
export function ResumeSyncing({
  account,
  onClose,
}: {
  account: Doc<"accounts">;
  onClose: () => void;
}) {
  const data = useData(),
    resume = useMutation(api.plaid.resumeAccount),
    { busy, run } = useTask();
  const item = data.institutions.find(
    (row) => row._id === account.detachedItemId,
  );
  return (
    <Modal
      open
      busy={busy}
      onClose={onClose}
      title={`Resume syncing ${account.name}?`}
    >
      <div className="disconnect-confirm">
        <p>
          Marten uses your existing {item?.institution ?? account.institution}{" "}
          connection and checks its history
          {item?.importFromDate
            ? ` since ${dateLabel(item.importFromDate)}`
            : ""}{" "}
          again. Saved transactions aren’t added twice, and the bank’s balance
          replaces this one.
        </p>
        <div className="account-form-footer">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            tone="primary"
            disabled={busy}
            icon={
              busy ? (
                <Loader2 size={16} className="spin" />
              ) : (
                <Link2 size={16} />
              )
            }
            onClick={() =>
              void run(
                () => resume({ accountId: account._id }),
                `${account.name} is syncing again`,
              ).then((resumed) => {
                if (resumed) onClose();
              })
            }
          >
            {busy ? "Resuming…" : "Resume syncing"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
