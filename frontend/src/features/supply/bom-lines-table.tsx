import { useMemo, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { User } from "@/types/auth";
import type { SupplyBomLookup } from "@/types/supply";
import type { BomCheckChange } from "@/types/supply.generated";
import { fileChips, narrowLines, type FileChip } from "./bom-file-chips";
import { BomFileResults } from "./bom-file-results";
import { fileRows, sortRows } from "./bom-file-rows";
import type { PartsSort } from "./parts-sort";
import { ProjectHeadline } from "./project-headline";
import { SearchBox } from "./search-box";
import { useBomRowDetail } from "./use-bom-row-detail";
import type { BomSupply } from "./use-bom-supply";

/** The lines of a BOM that is not a project's, as a project's Supply page shows its own: tiles, chips, search, table and details.
 * `actions` go at the end of the chips' row; with `changes`, a column says what differs from the check before. */
export function BomLinesTable({ supply, lookup, build, user, onBuild, actions, changes }: {
  supply: BomSupply;
  lookup: SupplyBomLookup;
  build: number;
  user: User | null;
  /** Lets the Build tile change the boards. */
  onBuild?: (boards: number) => void;
  actions?: ReactNode;
  changes?: Record<string, BomCheckChange[]>;
}) {
  const [chip, setChip] = useState<FileChip | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<PartsSort>("");
  const detail = useBomRowDetail(supply, user);
  const chips = useMemo(() => fileChips(supply.lines, lookup, changes), [supply.lines, lookup, changes]);
  // A chip whose last line is gone no longer filters.
  const active = chips.some((item) => item.key === chip) ? chip : null;
  const rows = useMemo(() => fileRows(supply.lines, lookup), [supply.lines, lookup]);
  const visible = useMemo(() => {
    const kept = new Set(narrowLines(supply.lines, lookup, active, query, changes));
    return sortRows(rows.filter((row) => kept.has(row.line)), sort);
  }, [rows, supply.lines, lookup, active, query, changes, sort]);
  const figures = useMemo(() => ({ rollup: lookup.rollup, attrition_percent: lookup.attrition_percent, parts: rows.map((row) => row.part) }), [lookup, rows]);
  const openPart = (partId: string) => detail.openLines(supply.lines.filter((line) => lookup.lines[line.key]?.part_id === partId).slice(0, 1));

  return (
    <>
      <ProjectHeadline supply={figures} boards={build} onOpenPart={openPart} onBoards={onBuild} />
      <div className="flex flex-wrap items-center gap-3">
        {chips.length > 0 ? (
          <div role="group" aria-label="Needs a look" className="flex flex-wrap gap-1">
            {chips.map((item) => (
              <Button key={item.key} size="sm" variant={active === item.key ? "default" : "outline"} aria-pressed={active === item.key} onClick={() => setChip(active === item.key ? null : item.key)}>
                {item.label}<span className="tabular-nums">{item.count.toLocaleString()}</span>
              </Button>
            ))}
          </div>
        ) : null}
        <SearchBox key={query} initial={query} onSearch={setQuery} placeholder="Part number, maker or reference" />
        {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
      </div>
      <BomFileResults rows={visible} currency={lookup.rollup.currency ?? ""} changes={changes} sort={sort} onSort={setSort} onDetails={(line) => detail.openLines([line])} />
      {detail.element}
    </>
  );
}
