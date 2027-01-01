import { useState } from "react";
import { ArrowLeftRight, Download, ExternalLink, File, Folder, X } from "lucide-react";

import { projectFileUrl } from "@/components/documentation-links";
import { FileDialog } from "@/components/file-dialog";
import { comparesAsDocument, isWebPage, wayToOpen, type VisualizerPlace } from "@/components/history-file-open";
import { Button } from "@/components/ui/button";
import { startBrowserDownload } from "@/lib/browser-download";
import { formatBytes } from "@/lib/file-utils";
import { baseName, inProject, inRepository, projectFileContentUrl, projectFileOf, type ProjectFile, type ProjectFiles } from "./file-tree";

/** Opens the Visualizers at a commit, on a tab and a sheet. */
export type OpenVisualizer = (commit: string, tab?: string, page?: string) => void;

/** A file as it was in a commit of its history. */
export interface FileVersion {
    name: string;
    url: string;
}

function detailOf(file: ProjectFile): string {
    if (file.kind === "link") return "A link to another file";
    if (file.kind === "submodule") return "A submodule: its files are in another repository";
    if (file.size === null) return "";
    const size = formatBytes(file.size);
    return file.available ? size : `${size}. Stored in Git LFS, not downloaded to the server`;
}

function FileActions({ projectId, listing, file, onOpenVisualizer }: {
    projectId: string;
    listing: ProjectFiles;
    file: ProjectFile;
    onOpenVisualizer: OpenVisualizer;
}) {
    const [reading, setReading] = useState(false);
    const name = baseName(file.path);
    const url = projectFileContentUrl(projectId, listing, file.path);
    const path = inRepository(listing.folder, file.path);
    const own = inProject(listing.project_folder, path);
    // The Visualizers and the reports are of this project.
    const way = wayToOpen(path, own === null ? undefined : projectFileOf(listing), file.outside_design);
    const showPlace = ({ tab, page }: VisualizerPlace) => onOpenVisualizer(listing.resolved_commit, tab, page);
    return (
        <>
            {way.action === "visualizer" && (
                <Button size="sm" variant="outline" onClick={() => showPlace(way)}>Open</Button>
            )}
            {way.action === "dialog" && <Button size="sm" variant="outline" onClick={() => setReading(true)}>Open</Button>}
            {way.action === "browser" && (
                <Button asChild size="sm" variant="outline">
                    {/* The files of a report load from the address of the project's files. */}
                    <a
                        href={own !== null && isWebPage(name) ? projectFileUrl(projectId, own, listing.resolved_commit) : url}
                        target="_blank"
                        rel="noopener"
                    >
                        <ExternalLink />
                        Open
                    </a>
                </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => startBrowserDownload(url, name)}>
                <Download />
                Download
            </Button>
            {reading && (
                <FileDialog
                    path={file.path}
                    fileUrl={(path) => projectFileContentUrl(projectId, listing, path)}
                    onClose={() => setReading(false)}
                />
            )}
        </>
    );
}

/** The file or folder whose commits are listed below. */
export function SelectedFile({ projectId, listing, path, name, lastVersion, since, onOpenVisualizer, onCompare, onClear }: {
    projectId: string;
    listing: ProjectFiles;
    /** From the folder that is listed; null for a file outside it. */
    path: string | null;
    /** The path to show. */
    name: string;
    /** What a file that is not in this revision last was. */
    lastVersion: FileVersion | null;
    /** The revision that `onCompare` compares with. */
    since: string | null;
    onOpenVisualizer: OpenVisualizer;
    /** Missing for a file that cannot be compared. */
    onCompare?: () => void;
    onClear: () => void;
}) {
    const file = listing.files.find((item) => item.path === path);
    const isFolder = path !== null && !file && listing.files.some((item) => item.path.startsWith(`${path}/`));
    const Icon = isFolder ? Folder : File;
    const gone = !file && !isFolder;
    const compares = onCompare && file && (comparesAsDocument(file.path)
        || wayToOpen(inRepository(listing.folder, file.path), projectFileOf(listing), file.outside_design).action === "visualizer");
    let detail = "Not in this revision";
    if (gone && lastVersion) detail = "Not in this revision. Its last version can be downloaded";
    if (file) detail = detailOf(file);
    else if (isFolder) detail = "Folder";
    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border px-3 py-2">
            <Icon className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1 basis-48">
                <p className="break-all text-sm font-medium">{name}</p>
                <p className="text-xs text-muted-foreground">{detail}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {compares && (
                    <Button size="sm" variant="outline" onClick={onCompare} title={`Compare with ${since}`}>
                        <ArrowLeftRight />
                        Compare
                    </Button>
                )}
                {gone && lastVersion && (
                    <Button size="sm" variant="outline" onClick={() => startBrowserDownload(lastVersion.url, lastVersion.name)}>
                        <Download />
                        Download
                    </Button>
                )}
                {file?.available && (
                    <FileActions key={file.path} projectId={projectId} listing={listing} file={file} onOpenVisualizer={onOpenVisualizer} />
                )}
                <Button size="icon-sm" variant="ghost" onClick={onClear} title="Show all commits" aria-label="Show all commits">
                    <X />
                </Button>
            </div>
        </div>
    );
}
