import { useRef, type ReactNode } from "react";

import { TableHead, TableHeader } from "@/components/ui/table-header";
import { useWindowedRows } from "@/lib/use-windowed-rows";
import { cn } from "@/lib/utils";
import type { BomCheckChange } from "@/types/supply.generated";
import { changeText } from "./bom-check-changes";
import type { FileLine } from "./bom-file-model";
import type { FileRow } from "./bom-file-rows";
import { untrackedLabel } from "./bom-supply";
import { ManufacturerHint } from "./bom-supply-cells";
import { clickColumn, columnOf, type PartsSort, type ProjectColumn, type SortColumn } from "./parts-sort";
import { BoardCells, CostCell, LineNotes, LinePriceCell, type ProjectLines } from "./project-line-cells";
import { ariaSort, SortHeader } from "./sort-header";
import { StatusDot } from "./status-dot";
import { formatLeadTime, formatStock, PROBLEM_LABEL } from "./supply-format";
import { JlcIcon, LifecycleIcon } from "./supply-icons";
import { VendorName } from "./vendor-name";

/** The lines of a BOM file, as a project's parts are listed. `changes` adds what differs from the check before. */
export function BomFileResults({ rows, currency, changes, sort, onSort, onDetails }: {
  rows: readonly FileRow[];
  /** What the totals are in. */
  currency: string;
  changes?: Record<string, BomCheckChange[]>;
  sort: PartsSort;
  onSort: (sort: PartsSort) => void;
  /** Opens a line; left out before there is a check. */
  onDetails?: (line: FileLine) => void;
}) {
  const tableRef = useRef<HTMLTableElement>(null);
  const shown = useWindowedRows(rows.length, tableRef);
  const on = columnOf(sort);
  const span = changes ? 10 : 9;
  const lines: ProjectLines = { byPart: new Map(), currency };
  const header = (column: SortColumn | ProjectColumn, label: string, right = true) => {
    const direction = on?.column === column ? on.direction : null;
    return (
      <TableHead numeric={right} className="whitespace-nowrap px-3 py-2" aria-sort={ariaSort(direction)}>
        <SortHeader label={label} direction={direction} align={right ? "right" : "left"} onSort={() => onSort(clickColumn(sort, column))} />
      </TableHead>
    );
  };
  if (rows.length === 0) return <p className="border border-dashed p-6 text-center text-sm text-muted-foreground">No part matches</p>;
  return (
    <div className="themed-scrollbar max-h-[calc(100vh-12rem)] min-h-64 overflow-auto">
      <div className="border">
        <table ref={tableRef} className="w-full text-sm">
          <TableHeader variant="sticky">
            <TableHead className="w-8 px-3 py-2"><span className="sr-only">Status</span></TableHead>
            {header("part", "Part", false)}
            {changes ? <TableHead className="px-3 py-2">Changes</TableHead> : null}
            {header("per_board", "Per board")}
            {header("need", "Need")}
            {header("stock", "In stock")}
            {header("price", "Price")}
            {header("cost", "Line cost")}
            <TableHead className="px-3 py-2">Vendor</TableHead>
            <TableHead className="w-10 px-3 py-2"><span className="sr-only">Lifecycle</span></TableHead>
          </TableHeader>
          <tbody>
            {shown.before > 0 ? <tr aria-hidden="true"><td colSpan={span} style={{ height: shown.before }} /></tr> : null}
            {rows.slice(shown.start, shown.end).map((row) => (
              <LineRow key={row.line.key} row={row} lines={lines} onDetails={onDetails}>
                {changes ? (
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{changes[row.line.key]?.map((change) => <span key={change.what} className="block">{changeText(change)}</span>)}</td>
                ) : null}
              </LineRow>
            ))}
            {shown.after > 0 ? <tr aria-hidden="true"><td colSpan={span} style={{ height: shown.after }} /></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** One line; `children` is the cell after the part. */
function LineRow({ row: { line, result, part }, lines, onDetails, children }: { row: FileRow; lines: ProjectLines; onDetails?: (line: FileLine) => void; children: ReactNode }) {
  const tracked = result?.state === "tracked";
  const buy = result?.bought_with ? null : result?.buy;
  return (
    <tr data-row className={cn("border-b last:border-0", onDetails && "cursor-pointer hover:bg-muted/30")} onClick={() => onDetails?.(line)}>
      <td className="px-3 py-2">{tracked ? <StatusDot status={part.status ?? "unknown"} /> : null}</td>
      <td className="px-3 py-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          {onDetails
            ? <button type="button" className="text-left font-medium hover:underline" onClick={(event) => { event.stopPropagation(); onDetails(line); }}>{part.mpn}</button>
            : <span className="font-medium">{part.mpn}</span>}
          <span className="text-xs text-muted-foreground">{line.manufacturer}{line.mpn && line.lcsc ? ` ${line.lcsc}` : ""}</span>
          {tracked ? <ManufacturerHint result={result} /> : null}
          <JlcIcon jlc={result?.jlc} />
        </div>
        {result?.problem ? <div className="text-xs text-destructive">{PROBLEM_LABEL[result.problem]}</div> : null}
        <LineNotes line={part} />
      </td>
      {children}
      <BoardCells line={part} />
      {tracked ? (
        <>
          <StockCell row={{ line, result, part }} />
          <LinePriceCell line={part} lines={lines} />
        </>
      ) : <td className="px-3 py-2 text-right text-xs text-muted-foreground" colSpan={2}>{result ? untrackedLabel(result) : ""}</td>}
      <CostCell line={part} lines={lines} />
      <td className="px-3 py-2 text-xs">{buy ? <span title={buy.sku}><VendorName provider={buy.provider} name={buy.connector_name} /></span> : null}</td>
      <td className="px-3 py-2">{part.lifecycle ? <LifecycleIcon lifecycle={part.lifecycle} /> : null}</td>
    </tr>
  );
}

function StockCell({ row: { result, part } }: { row: FileRow }) {
  const lead = part.short ? formatLeadTime(result?.lead_time_days) : "";
  return (
    <td className={`px-3 py-2 text-right tabular-nums ${part.short ? "text-destructive" : ""}`}>
      {result?.not_kept
        ? <span className="text-muted-foreground" title="Not kept, by the distributor's terms">Not kept</span>
        : part.stock === null ? <span className="text-muted-foreground">{formatStock(null)}</span> : formatStock(part.stock)}
      {lead ? <div className="whitespace-nowrap text-xs text-muted-foreground">{lead} lead time</div> : null}
    </td>
  );
}
