import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { User } from "@/types/auth";
import type { FileLine } from "./bom-file-model";
import { BomLinesTable } from "./bom-lines-table";
import { CheckUnread } from "./bom-supply-bar";
import { LoadError } from "./load-error";
import { SaveBomCheck } from "./save-bom-check";
import { useBomLinesSupply } from "./use-bom-supply";

/** Looks up the lines of a BOM that is not a project's, when asked to, and shows them as a project's Supply page does. */
export function BomLinesCheck({ lines, fileName, note, user, ready = true, onSaved }: {
  lines: FileLine[]; fileName: string; note: string | null; user: User | null; ready?: boolean; onSaved: (id: string) => void;
}) {
  const [build, setBuild] = useState(1);
  // What was asked for: changed lines hide the answer instead of ageing it.
  const [asked, setAsked] = useState<FileLine[] | null>(null);

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!ready || lines.length === 0 || asked === lines} onClick={() => setAsked(lines)}>
          Check {lines.length.toLocaleString()} distinct {lines.length === 1 ? "part" : "parts"}
        </Button>
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
      </div>
      {asked !== null && asked === lines ? <Checked lines={lines} fileName={fileName} user={user} build={build} onBuild={setBuild} onSaved={onSaved} /> : null}
    </>
  );
}

function Checked({ lines, fileName, user, build, onBuild, onSaved }: {
  lines: FileLine[]; fileName: string; user: User | null; build: number; onBuild: (boards: number) => void; onSaved: (id: string) => void;
}) {
  const supply = useBomLinesSupply(lines, user, { buildQuantity: build, attritionPercent: 0, keepPrevious: true });
  const { lookup } = supply;
  // Another number of boards reads again: the old figures stay, dimmed, until the new ones arrive.
  const reading = lookup !== null && lookup.build_quantity !== build;
  const makerless = lookup ? supply.lines.filter((line) => line.mpn && !line.manufacturer && lookup.lines[line.key]?.state !== "tracked").length : 0;
  const error = supply.error && (!lookup || reading) ? <LoadError error={supply.error} onRetry={supply.retry} /> : null;
  if (!lookup) return error ?? <Skeleton className="h-48 w-full" aria-label="Checking the parts" />;
  return (
    <>
      {error}
      {supply.truncated ? <p className="text-xs text-warning">First 2,000 parts only</p> : null}
      {makerless > 0 ? <p className="text-xs text-warning">{makerless.toLocaleString()} unchecked without a manufacturer</p> : null}
      <div className={`space-y-3 transition-opacity ${reading ? "opacity-50" : ""}`} aria-busy={reading}>
        <BomLinesTable
          supply={supply} lookup={lookup} build={build} user={user} onBuild={onBuild}
          actions={<><CheckUnread supply={supply} />{supply.canWatch ? <SaveBomCheck lines={supply.lines} fileName={fileName} build={build} onSaved={onSaved} /> : null}</>}
        />
      </div>
    </>
  );
}
