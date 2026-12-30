import { useEffect, useState } from "react";

import { fetchJson } from "@/lib/api";

/** Shortest query worth sending. "R" would match everything. */
export const MIN_QUERY_LENGTH = 2;
const DEBOUNCE_MS = 180;

/**
 * Reads an address that changes with what is typed; null reads nothing. Requests are debounced and superseded, so typing
 * a part number issues one search, and the last answer stays until the next one. A failure answers with nothing.
 */
export function useTypedRead<T>(url: string | null): { data: T | null; searching: boolean } {
  const [data, setData] = useState<T | null>(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!url) {
      setData(null);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    const settle = (next: T | null) => {
      if (controller.signal.aborted) return;
      setData(next);
      setSearching(false);
    };
    setSearching(true);
    const timer = window.setTimeout(() => {
      void fetchJson<T>(url, { signal: controller.signal }).then(settle, () => settle(null));
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [url]);

  return { data, searching };
}
