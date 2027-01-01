import type { ProjectSupplyPart, SupplyBomBuy, SupplyBomLineResult, SupplyBomLookup } from "@/types/supply";
import type { FileLine } from "./bom-file-model";
import { columnOf, type PartsSort } from "./parts-sort";

/** A line of a BOM file with what was found for it. `part` is the same in the shape of a project's line, which Supply's tiles and cells read. */
export interface FileRow {
  line: FileLine;
  result: SupplyBomLineResult | undefined;
  part: ProjectSupplyPart;
}

/** A purchase's unit price in the total's currency: its converted cost over the pieces bought. */
function unitInTotal(buy: SupplyBomBuy): string | null {
  return buy.in_base && buy.quantity ? String(Number((Number(buy.in_base) / buy.quantity).toFixed(4))) : null;
}

/** The lines of a file as the project's Supply page has its own (`_parts_with_ids` in project_supply.py); without figures before a check. */
export function fileRows(lines: readonly FileLine[], lookup: SupplyBomLookup | null): FileRow[] {
  const converted = lookup?.rollup.converted;
  return lines.map((line) => {
    const result = lookup?.lines[line.key];
    const buy = result?.buy;
    return {
      line,
      result,
      part: {
        key: line.key, manufacturer: line.manufacturer, mpn: line.mpn || line.lcsc || "", quantity: line.quantity, references: line.references.join(" "),
        part_id: result?.part_id ?? null, state: result?.state ?? "unknown", status: result?.status ?? null, status_from: result?.status_from ?? null,
        stock: result?.stock ?? null, short: result?.short === true, need: result?.need ?? null, lifecycle: result?.lifecycle ?? null,
        unit_price: buy?.unit_price ?? null, unit_currency: buy?.currency ?? null,
        unit_price_in_total: buy ? (converted ? unitInTotal(buy) : buy.unit_price) : null,
        buy_quantity: buy?.quantity ?? null, saving: buy?.saving ?? null, test_data: buy?.test_data === true,
        line_cost: buy && !result?.bought_with ? (converted ? buy.in_base : buy.extended) : null,
        in_library: result?.in_library ?? null, alternates: result?.alternates ?? [], stores: result?.stores ?? null,
        alerts: 0, notes: 0, prism_id: "",
      },
    };
  });
}

const number = (text: string | null) => (text === null ? null : Number(text));

const VALUE: Record<string, (part: ProjectSupplyPart) => string | number | null> = {
  part: (part) => part.mpn,
  per_board: (part) => part.quantity,
  need: (part) => part.need,
  stock: (part) => part.stock,
  price: (part) => number(part.unit_price_in_total ?? part.unit_price),
  cost: (part) => number(part.line_cost),
};

/** The rows by a column, those without a value last; in the file's order when no column is chosen. */
export function sortRows(rows: FileRow[], sort: PartsSort): FileRow[] {
  const on = columnOf(sort);
  if (!on) return rows;
  const value = VALUE[on.column];
  const way = on.direction === "asc" ? 1 : -1;
  return [...rows].sort((left, right) => {
    const [a, b] = [value(left.part), value(right.part)];
    if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
    return way * (typeof a === "string" ? a.localeCompare(String(b), undefined, { numeric: true }) : a - Number(b));
  });
}
