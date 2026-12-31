import type { SupplyBomLineResult, SupplyBomLookup } from "@/types/supply";
import type { BomCheckChange } from "@/types/supply.generated";
import type { FileLine } from "./bom-file-model";

/** What a chip over a checked BOM file counts and filters its lines by. */
export type FileChip = "changed" | "unchecked" | "no_maker" | "not_found" | "short" | "not_priced" | "end_of_life";

/** What each line has that the check before had not, by line key. */
type Changes = Record<string, BomCheckChange[]>;

const CHIPS: ReadonlyArray<{ key: FileChip; label: string; takes: (result: SupplyBomLineResult, changes: BomCheckChange[] | undefined, line: FileLine) => boolean }> = [
  { key: "changed", label: "Changed", takes: (_result, changes) => Boolean(changes?.length) },
  { key: "unchecked", label: "Unchecked", takes: (result) => result.state !== "tracked" },
  // Without its maker a part number cannot be checked once.
  { key: "no_maker", label: "No manufacturer", takes: (result, _changes, line) => result.state !== "tracked" && line.mpn !== "" && !line.manufacturer },
  { key: "not_found", label: "Not found", takes: (result) => result.problem === "not_found" },
  { key: "short", label: "Short for this build", takes: (result) => result.short === true },
  { key: "not_priced", label: "Not priced", takes: (result) => result.state === "tracked" && !result.buy && !result.bought_with && !result.not_kept },
  { key: "end_of_life", label: "End of life", takes: (result) => Boolean(result.lifecycle) && result.lifecycle !== "active" && result.lifecycle !== "unknown" },
];

/** The chips that take at least one line, with how many. */
export function fileChips(lines: readonly FileLine[], lookup: SupplyBomLookup, changes: Changes = {}): Array<{ key: FileChip; label: string; count: number }> {
  return CHIPS.flatMap(({ key, label, takes }) => {
    const count = lines.filter((line) => lookup.lines[line.key] && takes(lookup.lines[line.key], changes[line.key], line)).length;
    return count > 0 ? [{ key, label, count }] : [];
  });
}

/** The lines a chip and a search leave: a part number, LCSC number, manufacturer, or a whole reference ("C8" is not "C80"). */
export function narrowLines(lines: readonly FileLine[], lookup: SupplyBomLookup, chip: FileChip | null, query: string, changes: Changes = {}): FileLine[] {
  const takes = CHIPS.find((item) => item.key === chip)?.takes;
  const wanted = query.trim().toLowerCase();
  return lines.filter((line) => {
    const result = lookup.lines[line.key];
    if (takes && !(result && takes(result, changes[line.key], line))) return false;
    return wanted === "" || `${line.mpn}\n${line.lcsc ?? ""}\n${line.manufacturer}`.toLowerCase().includes(wanted)
      || line.references.join(" ").toLowerCase().split(/[\s,;]+/).includes(wanted);
  });
}
