/**
 * Filters agent connections and access keys to those that are neither revoked
 * nor expired at `now`, keeping expiry hides responsive on the client while
 * the Convex query stays pinned to its mount-time cutoff.
 */
export function liveAgentCredentials<
  T extends { revokedAt?: number; expiresAt: number },
>(rows: readonly T[], now: number): T[] {
  return rows.filter((row) => !row.revokedAt && row.expiresAt > now);
}
