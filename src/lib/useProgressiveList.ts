import { useEffect, useRef, useState } from "react";

/**
 * Renders a long list in batches: the first batch mounts immediately and the
 * next one is added as a sentinel after the last row nears the viewport. Pass
 * `resetKey` (such as the active search query) so background saves or syncs do
 * not collapse an already-scrolled list back to the first batch.
 */
export function useProgressiveList<T>(
  items: T[],
  batch = 100,
  resetKey: unknown = items,
) {
  const [limit, setLimit] = useState(batch);
  const sentinel = useRef<HTMLDivElement>(null);
  const hasMore = limit < items.length;
  useEffect(() => setLimit(batch), [resetKey, batch]);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting))
          setLimit((current) => current + batch);
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, batch, limit]);
  return { visible: items.slice(0, limit), hasMore, sentinel };
}
