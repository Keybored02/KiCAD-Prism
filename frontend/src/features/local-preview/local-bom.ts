import { buildFileLines, guessMapping } from "@/features/supply/bom-file-model";
import type { EcadSource } from "@/lib/ecad-viewer";
import { schematicParts, type LocalPart } from "./local-parts";

/** The parts to buy: without the ones left out of the BOM or not fitted. */
export const partsIn = (sources: readonly EcadSource[]): LocalPart[] =>
    schematicParts(sources).filter((part) => part.inBom && !part.dnp);

const ROLES = { manufacturer: 0, mpn: 1, lcsc: 2, quantity: null, references: null } as const;

/** One line for each different part, with the numbers its symbols carry. `skipped` counts the parts without one. */
export function bomOf(sources: readonly EcadSource[]) {
    const rows = partsIn(sources).map(({ fields }) => {
        const names = [...fields.keys()];
        const values = [...fields.values()];
        // Symbols can name their fields differently, so each one is read by itself.
        const { manufacturer, mpn, lcsc } = guessMapping(names);
        return [manufacturer, mpn, lcsc].map((at) => (at === null ? "" : values[at].replace(/^~$/, "")));
    });
    return buildFileLines(rows, ROLES);
}
