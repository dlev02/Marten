import { useEffect, useRef } from "react";

/**
 * Tracks whether a dialog's draft values differ from their initial snapshot
 * when the dialog opened (or reset when `resetKey` changes).
 */
export function useDirty(values: unknown, active = true, resetKey?: unknown) {
  const baseline = useRef<string | null>(null);
  const previousActive = useRef(false);
  const previousKey = useRef(resetKey);
  const serialized = JSON.stringify(values);

  useEffect(() => {
    const opening = active && !previousActive.current;
    const keyChanged = previousKey.current !== resetKey;
    previousActive.current = active;
    previousKey.current = resetKey;
    if (!active) {
      baseline.current = null;
      return;
    }
    if (opening || keyChanged || baseline.current === null) {
      baseline.current = serialized;
    }
  }, [active, resetKey, serialized]);

  if (!active || baseline.current === null) return false;
  return serialized !== baseline.current;
}
