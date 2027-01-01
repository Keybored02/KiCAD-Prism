import { useEffect, useState } from "react";

import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { EcadViewer } from "@/lib/ecad-viewer";
import { readSchematicFile } from "@/lib/schematic-file";
import { useServerState } from "@/lib/server-state";
import { DrawingDialog } from "./drawing-dialog";
import { EcadViewerControls } from "./ecad-viewer-controls";
import { EcadViewerHost } from "./ecad-viewer-host";

interface SchematicDialogProps {
    /** The schematic, as `fileUrl` takes it. */
    path: string;
    /** The address of the schematic, and of its sheets and project file. */
    fileUrl: (path: string) => string;
    onClose: () => void;
}

/** Draws a KiCad schematic that is not part of the board, such as a simulation circuit, over the page it was opened from. */
export function SchematicDialog({ path, fileUrl, onClose }: SchematicDialogProps) {
    const url = fileUrl(path);
    const name = path.slice(path.lastIndexOf("/") + 1);
    const { data: file, error } = useServerState(
        ["schematic-file", url], (signal) => readSchematicFile(path, fileUrl, signal), { retainMs: 0 },
    );
    const [drawError, setDrawError] = useState<string | null>(null);
    const [viewer] = useState(() => new EcadViewer("sch", {
        onLoadError: (cause) => setDrawError(cause instanceof Error && cause.message ? cause.message : "unknown error"),
    }));
    useEffect(() => () => viewer.dispose(), [viewer]);
    const [pagesWidth, setPagesWidth] = useState(0);
    const problem = error?.message ?? (drawError && `Could not draw this schematic: ${drawError}`);
    const hasSheets = file !== undefined && file.sources.filter((source) => source.filename.endsWith(".kicad_sch")).length > 1;

    return (
        <DrawingDialog name={name} url={url} onClose={onClose}>
            {problem && <LoadError error={problem} />}
            {!file && !error && <LoadingState label="Loading schematic" />}
            {file && file.missing.length > 0 && (
                <p className="text-sm text-warning">{`Sheets not found: ${file.missing.join(", ")}`}</p>
            )}
            {file && !drawError && (
                // The canvas has one pixel per screen pixel. At a display scale of 125% it can still start between two of them.
                <div className="relative min-h-0 flex-1 overflow-hidden rounded-md border [image-rendering:pixelated]">
                    <EcadViewerHost
                        viewer={viewer}
                        revisionKey={url}
                        sources={file.sources}
                        active
                        viewportInsets={{ left: hasSheets ? pagesWidth : 0 }}
                    />
                    {hasSheets && <EcadViewerControls context="SCH" viewer={viewer} onVisibleWidthChange={setPagesWidth} />}
                </div>
            )}
        </DrawingDialog>
    );
}
