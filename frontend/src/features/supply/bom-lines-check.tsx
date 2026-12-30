import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { User } from "@/types/auth";
import { fileChips, narrowLines, type FileChip } from "./bom-file-chips";
import type { FileLine } from "./bom-file-model";
import { BomFileResults } from "./bom-file-results";
import { rollupSentences } from "./bom-rollup-text";
import { BomSupplyBar } from "./bom-supply-bar";
import { SearchBox } from "./search-box";
import { WholeInput } from "./settings-group";
import { useBomRowDetail } from "./use-bom-row-detail";
import { useBomLinesSupply } from "./use-bom-supply";

const NOTHING: FileLine[] = [];

/** Looks up the lines of a BOM that is not a project's, when asked to, and shows them as a project's BOM does. */
export function BomLinesCheck({ lines, note, user, ready = true }: { lines: FileLine[]; note: string | null; user: User | null; ready?: boolean }) {
  const [build, setBuild] = useState(1);
  // What was asked for: changed lines or build hide the answer instead of ageing it.
  const [asked, setAsked] = useState<{ lines: FileLine[]; build: number } | null>(null);
  const [chip, setChip] = useState<FileChip | null>(null);
  const [query, setQuery] = useState("");
  const current = asked !== null && asked.lines === lines && asked.build === build;
  const supply = useBomLinesSupply(current ? lines : NOTHING, user, { buildQuantity: build, attritionPercent: 0 });
  const detail = useBomRowDetail(supply, user);
  const { lookup } = supply;
  const chips = useMemo(() => (lookup ? fileChips(supply.lines, lookup) : []), [supply.lines, lookup]);
  // A chip whose last line is gone no longer filters.
  const active = chips.some((item) => item.key === chip) ? chip : null;
  const visible = useMemo(() => (lookup ? narrowLines(supply.lines, lookup, active, query) : NOTHING), [supply.lines, lookup, active, query]);
  const makerless = lookup ? supply.lines.filter((line) => line.mpn && !line.manufacturer && lookup.lines[line.key]?.state !== "tracked").length : 0;

  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="bom-file-build" className="text-xs">Boards to build</Label>
          <WholeInput id="bom-file-build" className="h-9 w-28" value={build} low={1} high={1_000_000} onChange={setBuild} />
        </div>
        <Button
          disabled={!ready || lines.length === 0 || (current && supply.status === "loading")}
          onClick={() => { if (current) supply.retry(); else setAsked({ lines, build }); }}
        >
          Check {lines.length.toLocaleString()} distinct {lines.length === 1 ? "part" : "parts"}
        </Button>
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
        {makerless > 0 ? <span className="text-xs text-warning">{makerless.toLocaleString()} unchecked without a manufacturer</span> : null}
      </div>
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
      {current ? (
        <div className="border">
          <BomSupplyBar supply={supply} />
          {lookup ? <BomFileResults lines={visible} lookup={lookup} onDetails={(line) => detail.openLines([line])} /> : null}
        </div>
      ) : null}
      {detail.element}
    </>
  );
}
