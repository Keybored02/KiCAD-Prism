import { useMemo, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { User } from "@/types/auth";
import type { BomCheckChange } from "@/types/supply.generated";
import { fileChips, narrowLines, type FileChip } from "./bom-file-chips";
import type { FileLine } from "./bom-file-model";
import { BomFileResults } from "./bom-file-results";
import { rollupSentences } from "./bom-rollup-text";
import { SearchBox } from "./search-box";
import { useBomRowDetail } from "./use-bom-row-detail";
import type { BomSupply } from "./use-bom-supply";

const NOTHING: FileLine[] = [];

/** The lines of a BOM that is not a project's: totals, chips, search, table and details. `bar` goes on top of the table; with `changes`,
 * a column says what differs from the check before. */
export function BomLinesTable({ supply, build, user, bar, changes }: {
  supply: BomSupply;
  build: number;
  user: User | null;
  bar?: ReactNode;
  changes?: Record<string, BomCheckChange[]>;
}) {
  const [chip, setChip] = useState<FileChip | null>(null);
  const [query, setQuery] = useState("");
  const detail = useBomRowDetail(supply, user);
  const { lookup } = supply;
  const chips = useMemo(() => (lookup ? fileChips(supply.lines, lookup, changes) : []), [supply.lines, lookup, changes]);
  // A chip whose last line is gone no longer filters.
  const active = chips.some((item) => item.key === chip) ? chip : null;
  const visible = useMemo(() => (lookup ? narrowLines(supply.lines, lookup, active, query, changes) : NOTHING), [supply.lines, lookup, active, query, changes]);

  return (
    <>
      {lookup ? (
        <>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {rollupSentences(lookup.rollup, build, supply.lines).map((sentence) => <li key={sentence.text}>{sentence.text}</li>)}
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            {chips.length > 0 ? (
              <div role="group" aria-label="Needs a look" className="flex flex-wrap gap-1">
                {chips.map((item) => (
                  <Button key={item.key} size="sm" variant={active === item.key ? "default" : "outline"} aria-pressed={active === item.key} onClick={() => setChip(active === item.key ? null : item.key)}>
                    {item.label}<span className="tabular-nums opacity-70">{item.count.toLocaleString()}</span>
                  </Button>
                ))}
              </div>
            ) : null}
            <SearchBox key={query} initial={query} onSearch={setQuery} placeholder="Part number, maker or reference" />
          </div>
        </>
      ) : null}
      <div className="border">
        {bar}
        {lookup ? <BomFileResults lines={visible} lookup={lookup} changes={changes} onDetails={(line) => detail.openLines([line])} /> : null}
      </div>
      {detail.element}
    </>
  );
}
