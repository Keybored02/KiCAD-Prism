import type { SupplyBomLineResult, SupplyBomLookup } from "@/types/supply";
import type { FileLine } from "./bom-file-model";

/** What a chip over a checked BOM file counts and filters its lines by. */
export type FileChip = "unchecked" | "not_found" | "short" | "not_priced" | "end_of_life";

const CHIPS: ReadonlyArray<{ key: FileChip; label: string; takes: (result: SupplyBomLineResult) => boolean }> = [
  { key: "unchecked", label: "Unchecked", takes: (result) => result.state !== "tracked" },
  { key: "not_found", label: "Not found", takes: (result) => result.problem === "not_found" },
  { key: "short", label: "Short for this build", takes: (result) => result.short === true },
  { key: "not_priced", label: "Not priced", takes: (result) => result.state === "tracked" && !result.buy && !result.bought_with },
  { key: "end_of_life", label: "End of life", takes: (result) => Boolean(result.lifecycle) && result.lifecycle !== "active" && result.lifecycle !== "unknown" },
];

/** The chips that take at least one line, with how many. */
export function fileChips(lines: readonly FileLine[], lookup: SupplyBomLookup): Array<{ key: FileChip; label: string; count: number }> {
  return CHIPS.flatMap(({ key, label, takes }) => {
    const count = lines.filter((line) => lookup.lines[line.key] && takes(lookup.lines[line.key])).length;
    return count > 0 ? [{ key, label, count }] : [];
  });
}

/** The lines a chip and a search leave: a part number, LCSC number, manufacturer, or a whole reference ("C8" is not "C80"). */
export function narrowLines(lines: readonly FileLine[], lookup: SupplyBomLookup, chip: FileChip | null, query: string): FileLine[] {
  const takes = CHIPS.find((item) => item.key === chip)?.takes;
  const wanted = query.trim().toLowerCase();
  return lines.filter((line) => {
    const result = lookup.lines[line.key];
    if (takes && !(result && takes(result))) return false;
    return wanted === "" || `${line.mpn}\n${line.lcsc ?? ""}\n${line.manufacturer}`.toLowerCase().includes(wanted)
      || line.references.join(" ").toLowerCase().split(/[\s,;]+/).includes(wanted);
  });
}
