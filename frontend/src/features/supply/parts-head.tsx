import { TableHead } from "@/components/ui/table-header";
import { clickColumn, columnOf, type PartsSort, type ProjectColumn, type SortColumn } from "./parts-sort";
import { ariaSort, SortHeader } from "./sort-header";

/** Every list of parts gives its columns these widths, and the rest to the part, so they line up from one list to the next. */
const WIDTH: Record<SortColumn | ProjectColumn, string> = {
  part: "", per_board: "w-24", need: "w-24", stock: "w-36", price: "w-32", cost: "w-32",
};
export const VENDORS_WIDTH = "w-28";

/** The name of a column in a list of parts. It sorts the list only with `onSort`. */
export function PartsHead({ column, label, sort, onSort }: { column: SortColumn | ProjectColumn; label: string; sort: PartsSort; onSort?: (sort: PartsSort) => void }) {
  const on = columnOf(sort);
  const direction = on?.column === column ? on.direction : null;
  const numeric = column !== "part";
  return (
    <TableHead numeric={numeric} className={`whitespace-nowrap px-3 py-2 ${WIDTH[column]}`} aria-sort={onSort ? ariaSort(direction) : undefined}>
      {onSort ? <SortHeader label={label} direction={direction} align={numeric ? "right" : "left"} onSort={() => onSort(clickColumn(sort, column))} /> : label}
    </TableHead>
  );
}
