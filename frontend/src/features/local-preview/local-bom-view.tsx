import { useMemo, useState } from "react";

import { BomLinesCheck } from "@/features/supply/bom-lines-check";
import type { EcadSource } from "@/lib/ecad-viewer";
import type { User } from "@/types/auth";
import { bomOf } from "./local-bom";

/** The parts of the schematic. Nothing goes to the server until the user asks for a check. */
export function LocalBomView({ sources, user }: { sources: readonly EcadSource[]; user: User }) {
    const { lines, skipped } = useMemo(() => bomOf(sources), [sources]);
    const [actions, setActions] = useState<HTMLElement | null>(null);
    const note = skipped > 0
        ? `${skipped.toLocaleString()} ${skipped === 1 ? "part" : "parts"} left out: no part number`
        : null;
    return (
        <div className="themed-scrollbar h-full space-y-4 overflow-y-auto p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                    The check sends Supply only the manufacturer, part numbers and quantity of each line.{note ? ` ${note}` : ""}
                </p>
                <div ref={setActions} className="flex items-center gap-2" />
            </div>
            <BomLinesCheck lines={lines} user={user} headerSlot={actions} listed />
        </div>
    );
}
