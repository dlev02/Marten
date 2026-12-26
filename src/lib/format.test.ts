import { describe, expect, it } from "vitest";
import { utcDayStart } from "./format";

describe("utcDayStart", () => {
  it("buckets any timestamp on the same UTC calendar day to UTC midnight", () => {
    const midnight = Date.UTC(2026, 11, 26, 0, 0, 0, 0);
    const midday = Date.UTC(2026, 11, 26, 13, 42, 19, 500);
    const endOfDay = Date.UTC(2026, 11, 26, 23, 59, 59, 999);

    expect(utcDayStart(midnight)).toBe(midnight);
    expect(utcDayStart(midday)).toBe(midnight);
    expect(utcDayStart(endOfDay)).toBe(midnight);
    expect(new Date(utcDayStart(endOfDay)).toISOString().slice(0, 10)).toBe(
      "2026-12-26",
    );
  });

  it("rolls over cleanly at 00:00:00.000 UTC across day, leap-day, and year boundaries", () => {
    const beforeUtcMidnight = Date.UTC(2026, 11, 31, 23, 59, 59, 999);
    const afterUtcMidnight = Date.UTC(2027, 0, 1, 0, 0, 0, 0);

    expect(utcDayStart(beforeUtcMidnight)).toBe(Date.UTC(2026, 11, 31));
    expect(utcDayStart(afterUtcMidnight)).toBe(Date.UTC(2027, 0, 1));
    expect(utcDayStart(afterUtcMidnight) - utcDayStart(beforeUtcMidnight)).toBe(
      86_400_000,
    );

    const leapDayEnd = Date.UTC(2024, 1, 29, 23, 59, 59, 999);
    const marchFirstStart = Date.UTC(2024, 2, 1, 0, 0, 0, 0);
    expect(utcDayStart(leapDayEnd)).toBe(Date.UTC(2024, 1, 29));
    expect(utcDayStart(marchFirstStart)).toBe(Date.UTC(2024, 2, 1));
  });
});
