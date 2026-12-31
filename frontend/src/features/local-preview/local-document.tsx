import { useState } from "react";

import { CanvasBar } from "@/components/canvas-bar";
import { EcadViewerControls } from "@/components/ecad-viewer-controls";
import { EcadViewerHost } from "@/components/ecad-viewer-host";
import { MeasureReadout } from "@/components/pcb-measure";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import type { EcadSource, EcadViewer } from "@/lib/ecad-viewer";
import { cn } from "@/lib/utils";

/** One document of the design. It stays drawn while the other one shows. */
export function LocalDocument({ viewer, revisionKey, sources, error, active, rightInset }: {
    viewer: EcadViewer;
    revisionKey: string;
    sources: EcadSource[] | undefined;
    error: string | null;
    active: boolean;
    /** Width of the panel over the right side. */
    rightInset: number;
}) {
    const [inset, setInset] = useState(0);
    const context = viewer.view === "sch" ? "SCH" : "PCB";
    return (
        <div aria-hidden={!active} className={cn("absolute inset-0", active ? "visible" : "invisible")}>
            {error || !sources ? (
                <div className="flex h-full items-center justify-center p-8">
                    {error ? <LoadError error={error} className="max-w-xl" /> : <LoadingState label="Loading the design" />}
                </div>
            ) : (
                <>
                    <EcadViewerHost viewer={viewer} revisionKey={revisionKey} sources={sources} active={active} viewportInsets={{ left: inset, right: rightInset }} />
                    <EcadViewerControls context={context} viewer={viewer} onVisibleWidthChange={setInset} />
                    {context === "PCB" && (
                        <CanvasBar edge="bottom" left={inset} right={rightInset}>
                            <MeasureReadout viewer={viewer} />
                        </CanvasBar>
                    )}
                </>
            )}
        </div>
    );
}
