import { useEffect, useState, type CSSProperties } from "react";

import { Semantic3dControls } from "@/components/semantic-3d-controls";
import { SEMANTIC_VIEWER_THEME, selectionForRenderer } from "@/components/semantic-viewer-host";
import { Badge } from "@/components/ui/badge";
import type { EcadSource } from "@/lib/ecad-viewer";
import { useServerState } from "@/lib/server-state";
import { cn } from "@/lib/utils";
import { ensureSemanticViewerLoaded } from "@/lib/viewer-scripts";
import type { PrismSelection } from "@/types/prism-selection";
import type { PrismSemanticViewerElement, PrismSemanticViewerSelectionDetail } from "@/types/prism-semantic-viewer";
import { board3dBundle, makeBoard3d } from "./board-pack";
import type { LocalFile } from "./local-files";

/** The board in 3D, made in this browser. The bodies of the parts come from a 3D export of KiCad, if there is one. */
export function LocalBoard3d({ revisionKey, name, sources, exported, active, rightInset, selection, onSelect, onClear }: {
    revisionKey: string;
    /** The board's name, which its 3D export has too. */
    name: string;
    sources: EcadSource[];
    exported?: LocalFile;
    active: boolean;
    /** Width of the panel over the right side. */
    rightInset: number;
    selection: PrismSelection | null;
    onSelect: (selection: PrismSelection) => void;
    onClear: () => void;
}) {
    const { data, error } = useServerState(["local-board-3d", revisionKey], () => makeBoard3d(sources, exported), { retainMs: 0 });
    const [bundleUrl, setBundleUrl] = useState<string | null>(null);
    const [viewer, setViewer] = useState<PrismSemanticViewerElement | null>(null);
    const [ready, setReady] = useState(false);
    const [leftInset, setLeftInset] = useState(0);

    useEffect(() => { void ensureSemanticViewerLoaded(); }, []);
    useEffect(() => {
        if (!data) return;
        const pack = URL.createObjectURL(new Blob([data.pack]));
        const stackup = URL.createObjectURL(new Blob([JSON.stringify(data.looks)]));
        const parts = URL.createObjectURL(data.parts ?? new Blob());
        const bundle = URL.createObjectURL(new Blob([board3dBundle(pack, stackup, data.parts && parts)]));
        setBundleUrl(bundle);
        return () => {
            URL.revokeObjectURL(pack);
            URL.revokeObjectURL(stackup);
            URL.revokeObjectURL(bundle);
            URL.revokeObjectURL(parts);
        };
    }, [data]);
    useEffect(() => {
        if (!viewer) return;
        const markReady = () => setReady(true);
        const select = (event: Event) => {
            const picked = (event as CustomEvent<PrismSemanticViewerSelectionDetail>).detail?.selection;
            if (picked) onSelect({ ...picked, sourceContext: "3D" });
            else onClear();
        };
        viewer.addEventListener("prism-semantic-viewer:ready", markReady);
        viewer.addEventListener("prism-semantic-viewer:selectionchange", select);
        return () => {
            viewer.removeEventListener("prism-semantic-viewer:ready", markReady);
            viewer.removeEventListener("prism-semantic-viewer:selectionchange", select);
        };
    }, [onClear, onSelect, viewer]);
    useEffect(() => {
        if (!viewer || !ready || !active) return;
        const frame = window.requestAnimationFrame(() => {
            viewer.resize();
            viewer.setSelection(selectionForRenderer(selection));
        });
        return () => window.cancelAnimationFrame(frame);
    }, [active, ready, selection, viewer]);

    if (error) return <p role="alert" className={cn("p-6 text-sm text-destructive", !active && "hidden")}>{`Could not draw this board in 3D: ${error.message}`}</p>;
    if (!bundleUrl) return <p className={cn("p-6 text-sm text-muted-foreground", !active && "hidden")}>Preparing the 3D view...</p>;
    return (
        <div
            className={cn("absolute inset-0 overflow-hidden bg-muted/20", !active && "invisible")}
            style={{
                ...SEMANTIC_VIEWER_THEME,
                "--prism-viewport-inset-left": `${leftInset}px`,
                "--prism-viewport-inset-right": `${rightInset}px`,
            } as CSSProperties}
        >
            <prism-semantic-viewer
                ref={setViewer}
                bundle-url={bundleUrl}
                workspace="pcb"
                active={active ? "true" : undefined}
                className="block h-full min-h-0 w-full"
            />
            <Semantic3dControls viewer={viewer} onVisibleWidthChange={setLeftInset} />
            {!exported && (
                <Badge variant="secondary" className="pointer-events-none absolute top-3 shadow-sm" style={{ left: leftInset + 12 }}>
                    {`Board only. To see the parts, export ${name}.glb from KiCad next to it.`}
                </Badge>
            )}
        </div>
    );
}
