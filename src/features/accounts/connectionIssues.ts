import type { Id } from "../../../convex/_generated/dataModel";
import {
  providerName,
  type BankProvider,
  type ConnectionAttention as AttentionKind,
} from "../../../convex/lib/bankProviders";
import type { Metadata } from "../../lib/types";

export type ConnectionIssue = {
  key: string;
  provider: "plaid" | BankProvider;
  title: string;
  body: string;
  attention: AttentionKind;
  institutionName: string;
  logoUrl?: string;
  institutionsHash: string;
  plaidItemId?: Id<"plaidItems">;
  plaidProducts?: string[];
  externalUrl?: string;
  externalLabel?: string;
  accountIds: Id<"accounts">[];
};

export function providerDestination(provider: BankProvider) {
  return provider === "lunchflow"
    ? "https://lunchflow.app/destinations"
    : "https://beta-bridge.simplefin.org/";
}

function formatStoppedDate(syncedAt: number) {
  const label = new Date(syncedAt).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
  return `Balances and transactions stopped updating ${label}. Your history is safe.`;
}

/**
 * Collects every bank connection currently needing attention across Plaid,
 * SimpleFIN, and Lunch Flow. Healthy connections return an empty array.
 */
export function getConnectionIssues(data: Metadata): ConnectionIssue[] {
  const issues: ConnectionIssue[] = [];

  for (const item of data.institutions) {
    if (item.status !== "error" && !item.pendingReconnect) continue;
    const attention: AttentionKind = item.attention ?? "reconnect";
    const linkedAccounts = data.accounts.filter((a) => a.itemId === item._id);
    const title =
      attention === "wait"
        ? `${item.institution} is temporarily unavailable`
        : attention === "admin"
          ? "Bank connections need setup"
          : `${item.institution} needs to be reconnected`;
    const body =
      attention === "wait"
        ? (item.error ?? "Marten will try again automatically.")
        : attention === "admin"
          ? (item.error ??
            "Bank connections need an administrator to finish Plaid setup.")
          : item.syncedAt && !item.pendingReconnect
            ? formatStoppedDate(item.syncedAt)
            : (item.error ?? "Reconnect this bank to restore access.");
    issues.push({
      key: `plaid:${item._id}`,
      provider: "plaid",
      title,
      body,
      attention,
      institutionName: item.institution,
      logoUrl: item.logoUrl ?? linkedAccounts[0]?.logoUrl,
      institutionsHash: `#item-${item._id}`,
      plaidItemId: item._id,
      plaidProducts: item.products,
      accountIds: linkedAccounts.map((a) => a._id),
    });
  }

  for (const conn of data.bridgeConnections) {
    if (conn.status === "disconnected") continue;
    const provider: BankProvider = conn.provider ?? "simplefin";
    const name = providerName(provider);
    const linkedAccounts = data.accounts.filter(
      (a) => a.simplefinConnectionId === conn._id,
    );
    if (conn.status === "error") {
      const attention: AttentionKind = conn.attention ?? "reconnect";
      const title =
        attention === "reconnect"
          ? provider === "lunchflow"
            ? "Lunch Flow needs a new API key"
            : "SimpleFIN needs a new token"
          : `${name} is temporarily unavailable`;
      const body =
        attention === "reconnect" && conn.syncedAt
          ? formatStoppedDate(conn.syncedAt)
          : (conn.error ??
            `${name} could not finish importing. Marten will try again automatically.`);
      issues.push({
        key: `${provider}:${conn._id}`,
        provider,
        title,
        body,
        attention,
        institutionName: name,
        institutionsHash: `#connection-${provider}`,
        accountIds: linkedAccounts.map((a) => a._id),
      });
    } else if (conn.providerErrors?.length) {
      issues.push({
        key: `${provider}-provider:${conn._id}`,
        provider,
        title: `${name} reported a problem with a bank`,
        body: conn.providerErrors[0],
        attention: "wait",
        institutionName: name,
        institutionsHash: `#connection-${provider}`,
        externalUrl: providerDestination(provider),
        externalLabel: `Open ${name}`,
        accountIds: linkedAccounts.map((a) => a._id),
      });
    }
  }

  return issues;
}
