import { useMemo, useState } from "react";

import { CanvasBar } from "@/components/canvas-bar";
import { EcadViewerControls } from "@/components/ecad-viewer-controls";
import { EcadViewerHost } from "@/components/ecad-viewer-host";
import { MeasureReadout } from "@/components/pcb-measure";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { fetchChecked } from "@/lib/api";
import { EcadViewer, type EcadSource } from "@/lib/ecad-viewer";
import { useServerState } from "@/lib/server-state";

/** A board that isn't the project's own, such as a panel, in the viewer of the Visualizers. */
export function BoardFileDialog({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
    const board = useServerState(["board-file", url], async (signal) => (await fetchChecked(url, { signal }, "Could not load the board")).text());
    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent size="viewer" className="flex flex-col gap-0 p-0">
                <DialogHeader className="shrink-0 border-b px-4 py-3">
                    <DialogTitle>PCB</DialogTitle>
                    <DialogDescription className="truncate font-mono text-xs">{name}</DialogDescription>
                </DialogHeader>
                <div className="relative min-h-0 flex-1 overflow-hidden">
                    {board.error && <LoadError error={board.error.message} onRetry={() => void board.refresh()} />}
                    {board.loading && <LoadingState label="Loading the board" />}
                    {board.data && <Board key={url} url={url} content={board.data} />}
                </div>
            </DialogContent>
        </Dialog>
    );
}

function Board({ url, content }: { url: string; content: string }) {
    const [error, setError] = useState("");
    const [viewer] = useState(() => new EcadViewer("pcb", {
        onLoadError: (cause) => setError(cause instanceof Error ? cause.message : "Could not draw the board"),
    }));
    const [left, setLeft] = useState(0);
    const sources = useMemo<EcadSource[]>(() => [{ filename: "board.kicad_pcb", content }], [content]);
    if (error) return <LoadError error={error} />;
    return (
        <>
            <EcadViewerHost viewer={viewer} revisionKey={url} sources={sources} active viewportInsets={{ left }} />
            <EcadViewerControls context="PCB" viewer={viewer} onVisibleWidthChange={setLeft} />
            <CanvasBar edge="bottom" left={left} right={0}><MeasureReadout viewer={viewer} /></CanvasBar>
        </>
    );
}
