import { useMemo } from "react";
import { Cpu } from "lucide-react";

import { sameLayerColors, selectLayerColors } from "@/components/layer-colors";
import { SelectionInspector } from "@/components/selection-inspector";
import { SELECTION_INSPECTOR_RAIL_RESIZE, ViewerOverlayRail } from "@/components/viewer-overlay-rail";
import { useEcadViewer, type EcadView, type EcadViewerPair } from "@/lib/ecad-viewer";
import { netStatisticsRefForSelection } from "@/lib/prism-selection";
import type { PrismSelection, PrismSemanticIndex } from "@/types/prism-selection";
import { LocalLibraryRow } from "./local-library-row";

const ignoreTab = () => undefined;

/** The selected part or net, as in the Visualizers. It is open while something is selected. */
export function LocalSelectionPanel({ viewers, view, selection, index, propose, onClear, onWidth }: {
    viewers: EcadViewerPair;
    /** The document on screen, null in the other tabs. */
    view: EcadView | "3d" | null;
    selection: PrismSelection | null;
    index: PrismSemanticIndex | null;
    /** Proposes a part to the library, null when this user or this design cannot. */
    propose: ((reference: string) => Promise<string>) | null;
    onClear: () => void;
    onWidth: (width: number) => void;
}) {
    const layerColors = useEcadViewer(viewers.pcb, selectLayerColors, sameLayerColors);
    const generation = useEcadViewer(viewers.pcb, (state) => state.generation);
    const netStatistics = useMemo(() => {
        const net = netStatisticsRefForSelection(selection);
        return net ? viewers.pcb.getNetStatistics(net) : null;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- read again when the board has loaded
    }, [generation, selection, viewers]);
    const shown = view ? selection : null;
    const part = shown && shown.kind !== "net" && index?.indexes.componentByReference?.[shown.reference] !== undefined ? shown.reference : null;
    return (
        <ViewerOverlayRail
            activeTab={shown ? "selection" : null}
            tabs={[{ id: "selection", label: "Selection", icon: <Cpu className="mr-1.5 size-3.5" /> }]}
            onTabChange={ignoreTab}
            onClose={onClear}
            onVisibleWidthChange={onWidth}
            ariaLabel="Viewer details"
            resizable={SELECTION_INSPECTOR_RAIL_RESIZE}
        >
            {shown && (
                <SelectionInspector
                    selection={shown}
                    semanticIndex={index}
                    layerColors={layerColors}
                    netStatistics={netStatistics}
                    viewContext={view === "sch" ? "SCH" : "PCB"}
                    sourcing={part && propose ? <LocalLibraryRow reference={part} propose={() => propose(part)} /> : null}
                    onClear={onClear}
                />
            )}
        </ViewerOverlayRail>
    );
}
