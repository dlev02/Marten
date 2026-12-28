import { useState } from "react";

/**
 * Tracks whether a dialog's draft values differ from their initial snapshot
 * when the dialog opened (or reset when `resetKey` changes).
 */
export function useDirty(values: unknown, active = true, resetKey?: unknown) {
  const serialized = JSON.stringify(values);
  const [baseline, setBaseline] = useState({ active, resetKey, serialized });
  if (baseline.active !== active || !Object.is(baseline.resetKey, resetKey)) {
    setBaseline({ active, resetKey, serialized });
    return false;
  }
  return active && serialized !== baseline.serialized;
}
