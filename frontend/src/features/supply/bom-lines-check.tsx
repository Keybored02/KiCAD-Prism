import { useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import type { SupplyBomLookup } from "@/types/supply";
import type { FileLine } from "./bom-file-model";
import { BomFileResults } from "./bom-file-results";
import { rollupSentences } from "./bom-rollup-text";
import { lineInput } from "./bom-supply";
import { WholeInput } from "./settings-group";
import { lookupSupplyBom } from "./supply-api";
import { useConnectorSubmit } from "./use-connector-submit";

/** Looks up the lines of a BOM that is not a project's, when asked to. `listed` shows them before that too. */
export function BomLinesCheck({ lines, note, ready = true, listed = false }: {
  lines: FileLine[];
  note: string | null;
  ready?: boolean;
  listed?: boolean;
}) {
  const [build, setBuild] = useState(1);
  // The answer with the lines and build it was worked out from: changed lines or build hide it instead of ageing it.
  const [checked, setChecked] = useState<{ lookup: SupplyBomLookup; lines: FileLine[]; build: number } | null>(null);
  const { busy, error, run } = useConnectorSubmit();
  const lookup = checked && checked.lines === lines && checked.build === build ? checked.lookup : null;

  const check = () => run(async () => {
    const result = await lookupSupplyBom(lines.map(lineInput), { buildQuantity: build, attritionPercent: 0 });
    setChecked({ lookup: result, lines, build });
  });

  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="bom-file-build" className="text-xs">Boards to build</Label>
          <WholeInput id="bom-file-build" className="h-9 w-28" value={build} low={1} high={1_000_000} onChange={setBuild} />
        </div>
        <button
          type="button"
          className="h-9 border bg-primary px-3 text-sm text-primary-foreground disabled:opacity-50"
          disabled={busy || !ready || lines.length === 0}
          onClick={() => void check()}
        >
          Check {lines.length.toLocaleString()} distinct {lines.length === 1 ? "part" : "parts"}
        </button>
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
      </div>
      {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}
      {lookup ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {rollupSentences(lookup.rollup, build, lines).map((sentence) => <li key={sentence.text}>{sentence.text}</li>)}
        </ul>
      ) : null}
      {lookup || (listed && lines.length > 0) ? <BomFileResults lines={lines} lookup={lookup} /> : null}
    </>
  );
}
