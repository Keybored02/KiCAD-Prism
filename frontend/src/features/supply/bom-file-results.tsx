import { useRef } from "react";

import { useScrollBelowHead } from "@/lib/use-scroll-below-head";
import { useWindowedRows } from "@/lib/use-windowed-rows";
import { cn } from "@/lib/utils";
import type { SupplyBomLookup } from "@/types/supply";
import type { BomCheckChange } from "@/types/supply.generated";
import { changeText } from "./bom-check-changes";
import type { FileLine } from "./bom-file-model";
import { BOM_SUPPLY_COLUMNS } from "./bom-supply";
import { SupplyCell } from "./bom-supply-cells";

const LINE_COLUMNS = ["Reference", "Manufacturer Part Number", "Manufacturer", "Qty"];
const CELL = "border-b border-r px-2 py-1.5 align-top group-hover:bg-muted/40";

/** The lines of a BOM file with what the lookup found for each, in the columns a project's BOM has. `changes` adds what differs from the
 * check before. */
export function BomFileResults({ lines, lookup, changes, onDetails }: {
  lines: readonly FileLine[];
  /** What was found, once there is a check. */
  lookup: SupplyBomLookup | null;
  changes?: Record<string, BomCheckChange[]>;
  onDetails?: (line: FileLine) => void;
}) {
  const columns = [...LINE_COLUMNS, ...(changes ? ["Changes"] : []), ...BOM_SUPPLY_COLUMNS];
  const tableRef = useRef<HTMLTableElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLTableSectionElement>(null);
  const shown = useWindowedRows(lines.length, tableRef);
  useScrollBelowHead(scrollRef, headRef);
  return (
    <div ref={scrollRef} className="themed-scrollbar scroll-below-head max-h-[calc(100vh-12rem)] min-h-64 overflow-auto">
      <table ref={tableRef} className="w-full border-separate border-spacing-0 text-xs">
        <thead ref={headRef} className="sticky top-0 z-20 bg-muted shadow-sm">
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col" className="whitespace-nowrap border-b border-r px-2 py-2 text-left font-medium text-foreground">{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.before > 0 ? <tr aria-hidden="true"><td colSpan={columns.length} style={{ height: shown.before }} /></tr> : null}
          {lines.slice(shown.start, shown.end).map((line) => {
            const result = lookup?.lines[line.key];
            const references = line.references.join(" ");
            return (
              <tr key={line.key} data-row className="group">
                <td className={cn(CELL, "max-w-56 truncate font-mono text-muted-foreground")} title={references}>{references}</td>
                <td className={CELL}>
                  <span className="font-medium">{line.mpn || line.lcsc}</span>
                  {line.mpn && line.lcsc ? <span className="ml-2 text-muted-foreground">{line.lcsc}</span> : null}
                </td>
                <td className={CELL}>{line.manufacturer}</td>
                <td className={cn(CELL, "tabular-nums")}>{line.quantity.toLocaleString()}</td>
                {changes ? (
                  <td className={cn(CELL, "whitespace-nowrap")}>{changes[line.key]?.map((change) => <span key={change.what} className="block">{changeText(change)}</span>)}</td>
                ) : null}
                {BOM_SUPPLY_COLUMNS.map((column) => (
                  <td key={column} className={CELL}>
                    <SupplyCell column={column} supply={result ? { kind: "line", key: line.key, result } : { kind: "none" }} onDetails={() => onDetails?.(line)} />
                  </td>
                ))}
              </tr>
            );
          })}
          {shown.after > 0 ? <tr aria-hidden="true"><td colSpan={columns.length} style={{ height: shown.after }} /></tr> : null}
        </tbody>
      </table>
      {lines.length === 0 ? <p className="p-10 text-center text-sm text-muted-foreground">No part matches</p> : null}
    </div>
  );
}
