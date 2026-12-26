import { describe, expect, it } from "vitest";
import { liveAgentCredentials } from "./credentials";

describe("liveAgentCredentials", () => {
  const base = Date.UTC(2026, 11, 26, 12, 0, 0);

  it("drops revoked credentials and credentials whose expiresAt is at or before now", () => {
    const rows = [
      { id: "active", expiresAt: base + 60_000 },
      { id: "expiring-now", expiresAt: base },
      { id: "already-expired", expiresAt: base - 1 },
      { id: "revoked", expiresAt: base + 60_000, revokedAt: base - 10_000 },
    ];

    expect(liveAgentCredentials(rows, base).map((row) => row.id)).toEqual([
      "active",
    ]);
  });

  it("hides credentials as the display clock advances past expiresAt without refetching", () => {
    const rows = [
      { id: "short-lived", expiresAt: base + 60_000 },
      { id: "long-lived", expiresAt: base + 3_600_000 },
    ];

    expect(liveAgentCredentials(rows, base).map((row) => row.id)).toEqual([
      "short-lived",
      "long-lived",
    ]);
    expect(
      liveAgentCredentials(rows, base + 60_000).map((row) => row.id),
    ).toEqual(["long-lived"]);
    expect(
      liveAgentCredentials(rows, base + 3_600_000).map((row) => row.id),
    ).toEqual([]);
  });
});
