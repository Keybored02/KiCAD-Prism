import { applyViewState, type ViewStateElement } from "@/lib/view-state-apply";
import type { ViewState } from "@/lib/view-state-url";
import type { ECadViewerElement } from "@/types/ecad-viewer";

import type { Violation } from "./check-data";

/** Space around a violation on the board, in mm. */
const MARGIN = 5;
/** What the viewer lights the first item and the others with. */
const ITEM_COLORS = { sch: ["#c026d3", "#0369a1"], pcb: ["#ffe14d", "#ff4df0"] } as const;

type CadTab = "sch" | "pcb";
type Place = { x: number; y: number };

// An item without a position is reported at 0, 0.
const placeOf = ({ x, y }: { x: number | null; y: number | null }): Place | null =>
    (x || y) && x !== null && y !== null ? { x, y } : null;

const rounded = (mm: number) => Math.round(mm * 1000) / 1000;

/** The tab that lists a violation: the schematic has the ERC, the board the DRC. */
export const violationTab = ({ kind }: Violation): CadTab => (kind === "erc" ? "sch" : "pcb");

/** Where a violation can be marked: a component that the board lacks is only in the schematic. */
export const drawnOn = ({ kind, items }: Violation): CadTab =>
    kind === "erc" || !items.some(placeOf) ? "sch" : "pcb";

/** KiCad 10 names the root sheet for violations on any sheet. */
const sheetOf = ({ sheet }: Violation) => (sheet && sheet !== "/" ? sheet : undefined);

// Power symbols are not components.
const partsOf = ({ references }: Violation) => references.filter((reference) => !reference.startsWith("#"));

/** The link to a violation in the Visualizers, or `null` when the report does not say what it is on. */
export function violationView(violation: Violation): ViewState | null {
    const named = violation.items.some((item) => item.uuid || placeOf(item)) || partsOf(violation).length > 0;
    return named ? { section: "visualizers", tab: violationTab(violation), check: violation.id } : null;
}

/** The parts it names and the region it is in, for a viewer that cannot mark it. */
export function violationFocus(violation: Violation): ViewState {
    const sel = partsOf(violation);
    if (drawnOn(violation) === "sch") return { sel, page: sheetOf(violation) };
    const places = violation.items.flatMap((item) => placeOf(item) ?? []);
    const left = rounded(Math.min(...places.map(({ x }) => x)) - MARGIN);
    const top = rounded(Math.min(...places.map(({ y }) => y)) - MARGIN);
    const right = Math.max(...places.map(({ x }) => x)) + MARGIN;
    const bottom = Math.max(...places.map(({ y }) => y)) + MARGIN;
    return { sel, bbox: [left, top, rounded(right - left), rounded(bottom - top)] };
}

/** Mark a violation on the element it is drawn on. */
export async function showViolation(
    element: ViewStateElement & Pick<ECadViewerElement, "showIssue">, violation: Violation,
): Promise<void> {
    const pcb = drawnOn(violation) === "pcb";
    const items = violation.items.flatMap((item) => {
        if (!item.uuid) return [];
        // KiCad 10 scales the positions of ERC wrongly.
        return [{ uuid: item.uuid, ...(pcb && placeOf(item)) }];
    });
    const marked = items.length > 0 && await element.showIssue?.({
        context: pcb ? "PCB" : "SCH",
        severity: violation.severity === "error" ? "error" : "warning",
        items,
        page: sheetOf(violation),
    });
    if (!marked) await applyViewState(element, violationFocus(violation));
}

/** The colour an item is lit with, or `undefined` when the viewer does not mark violations. */
export function itemColor(violation: Violation, index: number): string | undefined {
    const viewer = customElements.get("ecad-viewer")?.prototype as Partial<ECadViewerElement> | undefined;
    return viewer?.showIssue && ITEM_COLORS[drawnOn(violation)][Math.min(index, 1)];
}
