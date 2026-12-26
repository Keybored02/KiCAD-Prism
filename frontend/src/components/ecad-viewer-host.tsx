import { useEffect, useLayoutEffect } from "react";

import type { EcadSource, EcadViewer } from "@/lib/ecad-viewer";
import type { EcadViewportInsets } from "@/types/ecad-viewer";

type EcadViewerHostProps = {
    viewer: EcadViewer;
    revisionKey: string;
    sources: EcadSource[];
    active: boolean;
    viewportInsets: EcadViewportInsets;
};

/** Mounts one element and hands it its sources, visibility and insets; the adapter does the rest. */
export function EcadViewerHost({ viewer, revisionKey, sources, active, viewportInsets }: EcadViewerHostProps) {
    const left = viewportInsets.left ?? 0;
    const right = viewportInsets.right ?? 0;
    const top = viewportInsets.top ?? 0;
    const bottom = viewportInsets.bottom ?? 0;
    useLayoutEffect(() => {
        viewer.load(revisionKey, sources);
    }, [revisionKey, sources, viewer]);
    useEffect(() => viewer.setActive(active), [active, viewer]);
    useLayoutEffect(
        () => viewer.setViewportInsets({ left, right, top, bottom }),
        [bottom, left, right, top, viewer],
    );
    return (
        <ecad-viewer
            ref={viewer.attach}
            style={{ width: "100%", height: "100%" }}
            show-header="false"
            show-selection-panel="false"
            hide-chrome="true"
            source-mode="host"
        />
    );
}
