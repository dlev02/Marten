import { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ExternalLink,
  Link2,
  Loader2,
  RefreshCw,
} from "lucide-react";
import type { Doc } from "../../../convex/_generated/dataModel";
import type { BankProvider } from "../../../convex/lib/bankProviders";
import { useData } from "../../lib/data";
import { Avatar, Button, Panel } from "../../components/folio/ui";
import { SimpleFinConnect } from "./SimpleFin";
import { useReconnect } from "./useReconnect";
import { getConnectionIssues, type ConnectionIssue } from "./connectionIssues";

export function ConnectionAttention({
  account,
  compact = false,
  onBeforeReconnect,
  onAddAccount,
}: {
  account?: Doc<"accounts">;
  compact?: boolean;
  onBeforeReconnect?: () => void;
  onAddAccount?: () => void;
}) {
  const data = useData();
  const { busy, reconnect } = useReconnect();
  const [bridgeReconnect, setBridgeReconnect] = useState<BankProvider | null>(
    null,
  );

  // Inside AccountDetail: also handle disconnected Plaid accounts clearly.
  if (account && !account.manual && account.itemId) {
    const item = data.institutions.find((i) => i._id === account.itemId);
    if (item?.status === "disconnected") {
      return (
        <div className="connection-attention-inline">
          <AlertCircle size={16} className="connection-attention-icon muted" />
          <div className="connection-attention-text">
            <strong>Disconnected · history kept</strong>
            <span>
              This account stopped syncing when {item.institution} was
              disconnected.
            </span>
          </div>
          {onAddAccount && (
            <Button icon={<Link2 size={14} />} onClick={onAddAccount}>
              Connect again
            </Button>
          )}
        </div>
      );
    }
  }

  const allIssues = getConnectionIssues(data);
  const issues = account
    ? allIssues.filter((issue) => issue.accountIds.includes(account._id))
    : allIssues;
  if (!issues.length) return null;

  const shown = compact ? issues.slice(0, 1) : issues.slice(0, 2);
  const remaining = issues.length - shown.length;

  const renderRow = (issue: ConnectionIssue) => (
    <div className="connection-attention-row" key={issue.key}>
      {!account && (
        <Avatar
          name={issue.institutionName}
          logo={issue.logoUrl}
          size="small"
        />
      )}
      <AlertCircle
        size={16}
        className="connection-attention-icon"
        aria-hidden="true"
      />
      <div className="connection-attention-text">
        <strong>{issue.title}</strong>
        <span>{issue.body}</span>
      </div>
      <div className="connection-attention-actions">
        {issue.attention === "reconnect" &&
          issue.provider === "plaid" &&
          issue.plaidItemId && (
            <Button
              disabled={busy}
              icon={
                busy ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <Link2 size={14} />
                )
              }
              onClick={() =>
                void reconnect(
                  issue.plaidItemId!,
                  issue.plaidProducts ?? [],
                  onBeforeReconnect,
                )
              }
            >
              {busy ? "Opening…" : "Reconnect"}
            </Button>
          )}
        {issue.attention === "reconnect" && issue.provider !== "plaid" && (
          <Button
            icon={<RefreshCw size={14} />}
            onClick={() => setBridgeReconnect(issue.provider as BankProvider)}
          >
            Reconnect
          </Button>
        )}
        {issue.externalUrl && issue.externalLabel && (
          <a
            className="f-button default"
            href={issue.externalUrl}
            target="_blank"
            rel="noreferrer"
          >
            {issue.externalLabel}
            <ExternalLink size={13} />
          </a>
        )}
        <Link
          className="text-link connection-attention-link"
          to={`/settings/institutions${issue.institutionsHash}`}
          onClick={onBeforeReconnect}
        >
          Institutions
        </Link>
      </div>
    </div>
  );

  return (
    <>
      {account ? (
        <div className="connection-attention-inline-wrap" role="status">
          {shown.map(renderRow)}
        </div>
      ) : (
        <Panel
          className={`connection-attention ${compact ? "compact" : ""}`}
        >
          <div role="status">
            {shown.map(renderRow)}
            {remaining > 0 && (
              <div className="connection-attention-more">
                <Link className="text-link" to="/settings/institutions">
                  View {remaining} more in Institutions
                </Link>
              </div>
            )}
          </div>
        </Panel>
      )}
      {bridgeReconnect && (
        <SimpleFinConnect
          provider={bridgeReconnect}
          onClose={() => setBridgeReconnect(null)}
          onConnected={() => setBridgeReconnect(null)}
        />
      )}
    </>
  );
}
