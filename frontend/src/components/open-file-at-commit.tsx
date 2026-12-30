import { useState } from "react";
import { Download, Eye } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { startBrowserDownload } from "@/lib/browser-download";
import { projectCommitFileUrl } from "./documentation-links";
import { FileDialog } from "./file-dialog";
import { fileHistoryContentUrl, type FileHistory, type FileHistoryEntry } from "./file-history";
import { isSchematic, wayToOpen, type VisualizerPlace } from "./history-file-open";

interface OpenFileAtCommitProps {
    projectId: string;
    /** The revision the history is of. */
    revision: string | null;
    entry: FileHistoryEntry;
    history: FileHistory;
    /** The project file in this commit, null when it is not known; undefined when the project cannot be opened there. */
    projectFile: string | null | undefined;
    /** Whether the project's design does not use this schematic in this commit. */
    isOutsideDesign: (path: string) => Promise<boolean>;
    onOpenVisualizer: (place: VisualizerPlace) => void;
}

/** In a file's history, the button of a commit that opens that file instead of the project. */
export function OpenFileAtCommit({ projectId, revision, entry, history, projectFile, isOutsideDesign, onOpenVisualizer }: OpenFileAtCommitProps) {
    const [reading, setReading] = useState(false);
    if (entry.removed) return null;
    const path = entry.path ?? history.path;
    const name = path.slice(path.lastIndexOf("/") + 1);
    const url = fileHistoryContentUrl(projectId, revision, entry, history);
    const downloads = wayToOpen(path, projectFile).action === "download";
    const open = async () => {
        const outside = projectFile !== undefined && isSchematic(path) && await isOutsideDesign(path);
        const way = wayToOpen(path, projectFile, outside);
        if (way.action === "visualizer") onOpenVisualizer(way);
        else if (way.action === "dialog") setReading(true);
        else if (way.action === "browser") window.open(url, "_blank", "noopener");
        else startBrowserDownload(url, name);
    };
    const Icon = downloads ? Download : Eye;
    const label = `${downloads ? "Download" : "Open"} ${name} as it was in this commit`;
    return (
        <>
            <Tooltip>
                <TooltipTrigger asChild>
                    <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => void open()} aria-label={label}>
                        <Icon className="h-3 w-3" />
                    </Button>
                </TooltipTrigger>
                <TooltipContent>{label}</TooltipContent>
            </Tooltip>
            {reading && (
                <FileDialog
                    path={path}
                    fileUrl={(file) => file === path ? url : projectCommitFileUrl(projectId, entry.full_hash, file, revision)}
                    onClose={() => setReading(false)}
                />
            )}
        </>
    );
}
