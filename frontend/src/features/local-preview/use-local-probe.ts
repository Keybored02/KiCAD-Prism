import { useEffect } from "react";

import { usePrismCrossProbe } from "@/hooks/use-prism-cross-probe";
import type { EcadView, EcadViewerPair } from "@/lib/ecad-viewer";
import { crossProbeRequestForSelection, normalizeEcadSelection } from "@/lib/prism-selection";

/** Double-clicking a part or a net in one document finds it in the other. */
export function useLocalProbe(viewers: EcadViewerPair, revisionKey: string) {
    const { crossProbe, clear, registerClient, notifyClientReady } = usePrismCrossProbe(null);
    useEffect(() => {
        const register = (view: EcadView) => {
            const context = view === "sch" ? "SCH" : "PCB";
            const viewer = viewers.get(view);
            return registerClient({
                id: view,
                context,
                isReady: () => viewer.isReady(revisionKey),
                applySelection: (selection) => {
                    if (selection) void viewer.requestCrossProbe(crossProbeRequestForSelection(selection, context, null));
                    else viewer.clearSelection();
                },
            });
        };
        const offSchematic = register("sch");
        const offBoard = register("pcb");
        const offProbe = viewers.on("crossprobe", (detail) => {
            const selection = normalizeEcadSelection(detail);
            if (selection) crossProbe(selection);
        });
        const offSelection = viewers.on("selection", (detail) => { if (!normalizeEcadSelection(detail)) clear(); });
        const offReady = viewers.on("ready", (_detail, view) => notifyClientReady(view));
        return () => {
            offSchematic();
            offBoard();
            offProbe();
            offSelection();
            offReady();
        };
    }, [clear, crossProbe, notifyClientReady, registerClient, revisionKey, viewers]);
    /** A document that was hidden when it was asked is asked again once it shows. */
    return notifyClientReady;
}
