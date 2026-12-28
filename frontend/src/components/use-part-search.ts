import { MIN_QUERY_LENGTH, useTypedRead } from "@/hooks/use-typed-read";

/** One row for a part, found in the library, in supply, or both. */
export interface PartSearchRow {
  key: string;
  label: string;
  manufacturer: string;
  library: { component_id: string; name: string; stage: string } | null;
  supply: { part_id: string; status?: string; stock?: number | null; lifecycle?: string; tracked?: boolean } | null;
}

const LIMIT = 8;
const NO_ROWS: PartSearchRow[] = [];

/** Parts matching the query, library components and supply parts merged on the server so a part is found once. */
export function usePartSearch(open: boolean, enabled: boolean, query: string): { rows: PartSearchRow[]; searching: boolean } {
  const trimmed = query.trim();
  const active = open && enabled && trimmed.length >= MIN_QUERY_LENGTH;
  const { data, searching } = useTypedRead<{ items: PartSearchRow[] }>(
    active ? `/api/search/parts?${new URLSearchParams({ q: trimmed, limit: String(LIMIT) })}` : null,
  );
  return { rows: data?.items ?? NO_ROWS, searching };
}
