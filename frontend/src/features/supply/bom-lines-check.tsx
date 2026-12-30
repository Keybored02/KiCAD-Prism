import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { User } from "@/types/auth";
import type { FileLine } from "./bom-file-model";
import { BomFileResults } from "./bom-file-results";
import { BomLinesTable } from "./bom-lines-table";
import { BomSupplyBar } from "./bom-supply-bar";
import { SaveBomCheck } from "./save-bom-check";
import { WholeInput } from "./settings-group";
import { useBomLinesSupply } from "./use-bom-supply";

const NOTHING: FileLine[] = [];

/** Looks up the lines of a BOM that is not a project's, when asked to, and shows them as a project's BOM does. `listed` shows them before
 * that too. A check can be saved only with `onSaved`. */
export function BomLinesCheck({ lines, fileName = "", note, user, ready = true, listed = false, onSaved }: {
  lines: FileLine[]; fileName?: string; note: string | null; user: User | null; ready?: boolean; listed?: boolean; onSaved?: (id: string) => void;
}) {
  const [build, setBuild] = useState(1);
  // What was asked for: changed lines or build hide the answer instead of ageing it.
  const [asked, setAsked] = useState<{ lines: FileLine[]; build: number } | null>(null);
  const current = asked !== null && asked.lines === lines && asked.build === build;
  const supply = useBomLinesSupply(current ? lines : NOTHING, user, { buildQuantity: build, attritionPercent: 0 });
  const { lookup } = supply;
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
        {lookup && supply.canWatch && onSaved ? <SaveBomCheck lines={supply.lines} fileName={fileName} build={build} onSaved={onSaved} /> : null}
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
        {makerless > 0 ? <span className="text-xs text-warning">{makerless.toLocaleString()} unchecked without a manufacturer</span> : null}
      </div>
      {current ? <BomLinesTable supply={supply} build={build} user={user} bar={<BomSupplyBar supply={supply} />} /> : null}
      {listed && !lookup && lines.length > 0 ? <div className="border"><BomFileResults lines={lines} lookup={null} /></div> : null}
    </>
  );
}
