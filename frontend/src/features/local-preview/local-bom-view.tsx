import { useMemo } from "react";

import { BomLinesCheck } from "@/features/supply/bom-lines-check";
import type { EcadSource } from "@/lib/ecad-viewer";
import { bomOf } from "./local-bom";

/** The parts of the schematic. Nothing goes to the server until the user asks for a check. */
export function LocalBomView({ sources }: { sources: readonly EcadSource[] }) {
    const { lines, skipped } = useMemo(() => bomOf(sources), [sources]);
    const note = skipped > 0
        ? `${skipped.toLocaleString()} ${skipped === 1 ? "part" : "parts"} without a part number or LCSC number left out.`
        : null;
    return (
        <div className="themed-scrollbar h-full space-y-4 overflow-y-auto p-4">
            <p className="text-xs text-muted-foreground">
                The check sends Supply only the manufacturer, part numbers and quantity of each line. Prism saves nothing.
            </p>
            <BomLinesCheck lines={lines} note={note} listed />
        </div>
    );
}
