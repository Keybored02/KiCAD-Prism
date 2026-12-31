import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { User } from "@/types/auth";
import type { FileLine } from "./bom-file-model";
import { BomFileResults } from "./bom-file-results";
import { fileRows, sortRows } from "./bom-file-rows";
import { BomLinesTable } from "./bom-lines-table";
import { CheckUnread } from "./bom-supply-bar";
import { HeaderActions } from "./header-actions";
import { LoadError } from "./load-error";
import type { PartsSort } from "./parts-sort";
import { SaveBomCheck } from "./save-bom-check";
import { useBomLinesSupply } from "./use-bom-supply";

/** Looks up the lines of a BOM that is not a project's, when asked to, and shows them as a project's Supply page does. `listed` shows
 * them before that too. A check can be saved only with `onSaved`. */
export function BomLinesCheck({ lines, fileName = "", user, ready = true, listed = false, headerSlot, onAsk, onSaved }: {
  lines: FileLine[]; fileName?: string; user: User | null; ready?: boolean; listed?: boolean;
  /** The page's title row, for the buttons. */
  headerSlot?: HTMLElement | null;
  onAsk?: () => void;
  onSaved?: (id: string) => void;
}) {
  const [build, setBuild] = useState(1);
  // What was asked for: changed lines hide the answer instead of ageing it.
  const [asked, setAsked] = useState<FileLine[] | null>(null);

  if (asked !== null && asked === lines) return <Checked lines={lines} fileName={fileName} user={user} build={build} headerSlot={headerSlot} onBuild={setBuild} onSaved={onSaved} />;
  return (
    <>
      <HeaderActions slot={headerSlot}>
        <Button disabled={!ready || lines.length === 0} onClick={() => { setAsked(lines); onAsk?.(); }}>
          Check {lines.length.toLocaleString()} distinct {lines.length === 1 ? "part" : "parts"}
        </Button>
      </HeaderActions>
      {listed && lines.length > 0 ? <Listed lines={lines} /> : null}
    </>
  );
}

/** The lines before a check. */
function Listed({ lines }: { lines: FileLine[] }) {
  const [sort, setSort] = useState<PartsSort>("");
  const rows = useMemo(() => sortRows(fileRows(lines, null), sort), [lines, sort]);
  return <BomFileResults rows={rows} currency="" sort={sort} onSort={setSort} />;
}

function Checked({ lines, fileName, user, build, headerSlot, onBuild, onSaved }: {
  lines: FileLine[]; fileName: string; user: User | null; build: number; headerSlot?: HTMLElement | null; onBuild: (boards: number) => void; onSaved?: (id: string) => void;
}) {
  const supply = useBomLinesSupply(lines, user, { buildQuantity: build, attritionPercent: 0, keepPrevious: true });
  const { lookup } = supply;
  // Another number of boards reads again: the old figures stay, dimmed, until the new ones arrive.
  const reading = lookup !== null && lookup.build_quantity !== build;
  const error = supply.error && (!lookup || reading) ? <LoadError error={supply.error} onRetry={supply.retry} /> : null;
  if (!lookup) return error ?? <Skeleton className="h-48 w-full" aria-label="Checking the parts" />;
  return (
    <>
      <HeaderActions slot={headerSlot}>
        <CheckUnread supply={supply} />
        {supply.canWatch && onSaved ? <SaveBomCheck lines={supply.lines} fileName={fileName} build={build} onSaved={onSaved} /> : null}
      </HeaderActions>
      {error}
      {supply.truncated ? <p className="text-xs text-warning">First 2,000 parts only</p> : null}
      <div className={`space-y-3 transition-opacity ${reading ? "opacity-50" : ""}`} aria-busy={reading}>
        <BomLinesTable supply={supply} lookup={lookup} build={build} user={user} onBuild={onBuild} />
      </div>
    </>
  );
}
