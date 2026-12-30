import { useMemo, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";

import { ResizablePanel } from "@/components/ui/resizable-panel";
import { Skeleton } from "@/components/ui/skeleton";
import { comparesAsDocument } from "@/components/history-file-open";
import { useCachedFetch, type CachedFetch } from "@/hooks/use-cached-fetch";
import { cn } from "@/lib/utils";
import { FileFilter, revisionLabel, type NamedRevision } from "./file-filter";
import { filteredFiles, fromList, inList, inProject, type DeletedProjectFiles, type ProjectFileChanges, type ProjectFiles } from "./file-tree";
import { FolderPath } from "./folder-path";
import { ProjectFileList } from "./project-file-list";
import { SelectedFile, type FileVersion, type OpenVisualizer } from "./selected-file";

/** The project's files beside the commits that changed the selected one. Hidden, it leaves the commits alone. */
export function HistoryFiles({ projectId, files, shown, revisions, lastVersion, onOpenVisualizer, onCompare, children }: {
    projectId: string;
    files: CachedFetch<ProjectFiles>;
    shown: boolean;
    /** The releases and commits to look for changes since. */
    revisions: NamedRevision[];
    /** The newest version of the selected file, which may not be in this revision. */
    lastVersion: FileVersion | null;
    onOpenVisualizer: OpenVisualizer;
    /** Compares the selected file, from the top of the repository, between two commits. Missing when the reader cannot. */
    onCompare?: (base: string, head: string, path: string) => void;
    /** The commits. They stay mounted, so nothing chosen in them is lost. */
    children: ReactNode;
}) {
    const [params, setParams] = useSearchParams();
    const listing = files.data;
    const chosen = params.get("file") ?? params.get("folder");
    const selected = listing && chosen ? inProject(listing.folder, chosen) : null;

    const since = params.get("since");
    const filter = since ? "changes" : params.has("deleted") && "deleted";
    let filterUrl: string | null = null;
    if (listing && filter) {
        const query = new URLSearchParams({ commit: listing.resolved_commit });
        if (since) query.set("since", since);
        if (listing.folder !== listing.project_folder) query.set("folder", listing.folder);
        filterUrl = `/api/projects/${projectId}/project-files/${filter}?${query}`;
    }
    const answer = useCachedFetch<ProjectFileChanges | DeletedProjectFiles>(filterUrl, "Failed to load the files", shown);
    const rows = useMemo(
        () => listing && filter && answer.data ? filteredFiles(listing, answer.data) : undefined,
        [listing, filter, answer.data],
    );
    const changes = since && answer.data && "since" in answer.data ? answer.data : null;
    let emptyNote = "This folder is empty in this revision";
    if (since) emptyNote = `No file changed since ${revisionLabel(revisions, since)}`;
    else if (filter) emptyNote = "No file was deleted";
    const error = files.error ?? (filter ? answer.error : undefined);

    // The Visualizers compare two revisions of the project only when it was in the same folder. A document can move.
    const change = chosen ? changes?.files.find((file) => file.path === chosen)?.change : undefined;
    const comparable = onCompare && since && listing && chosen && (change === "modified" || change === "renamed")
        && (comparesAsDocument(chosen) || changes?.since_project_folder === listing.project_folder);

    const select = (path: string | null, kind: "file" | "folder" = "file") => setParams((current) => {
        const next = new URLSearchParams(current);
        next.delete("file");
        next.delete("folder");
        if (path && listing) next.set(kind, fromList(listing, path));
        return next;
    }, { replace: true });

    const startFrom = (folder: string) => setParams((current) => {
        const next = new URLSearchParams(current);
        next.delete("root");
        if (listing && folder !== listing.project_folder) next.set("root", `/${folder}`);
        return next;
    }, { replace: true });

    return (
        <div className={cn(shown && "flex flex-col gap-6 lg:flex-row lg:items-start")}>
            {/* Kept once loaded, so the open folders and the search are still there. */}
            {(shown || listing) && (
                <ResizablePanel
                    side="left"
                    storageKey="prism:project-files-width"
                    defaultWidth={320}
                    aria-label="Files"
                    className={cn(
                        "h-80 max-lg:!w-full max-lg:border-r-0 lg:sticky lg:top-0 lg:h-[calc(100dvh-10rem)] lg:pr-3 max-lg:[&>[role=separator]]:hidden",
                        !shown && "hidden",
                    )}
                >
                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    {!listing && !error && <Skeleton className="h-full w-full" />}
                    {listing && (
                        <div className="flex min-h-0 flex-1 flex-col gap-2">
                            <FolderPath listing={listing} busy={files.busy} onChoose={startFrom} />
                            <FileFilter revisions={revisions} />
                            {filter && !rows && !error && <Skeleton className="h-full w-full" />}
                            {(!filter || rows) && (
                                <ProjectFileList
                                    key={`${listing.folder}?${filter ? answer.url : ""}`}
                                    listing={listing}
                                    files={rows}
                                    emptyNote={emptyNote}
                                    selected={chosen && inList(listing, chosen)}
                                    onSelect={select}
                                />
                            )}
                        </div>
                    )}
                </ResizablePanel>
            )}
            <div className="min-w-0 flex-1 space-y-4">
                {shown && listing && chosen && (
                    <SelectedFile
                        projectId={projectId}
                        listing={listing}
                        path={selected}
                        name={selected ?? chosen}
                        lastVersion={lastVersion}
                        onOpenVisualizer={onOpenVisualizer}
                        onCompare={comparable ? () => onCompare(since, listing.resolved_commit, chosen) : undefined}
                        since={since && revisionLabel(revisions, since)}
                        onClear={() => select(null)}
                    />
                )}
                {children}
            </div>
        </div>
    );
}
