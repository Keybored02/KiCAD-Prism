import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";

import { ResizablePanel } from "@/components/ui/resizable-panel";
import { Skeleton } from "@/components/ui/skeleton";
import type { CachedFetch } from "@/hooks/use-cached-fetch";
import { cn } from "@/lib/utils";
import { inProject, inRepository, type ProjectFiles } from "./file-tree";
import { FolderPath } from "./folder-path";
import { ProjectFileList } from "./project-file-list";
import { SelectedFile, type OpenVisualizer } from "./selected-file";

/** The project's files beside the commits that changed the selected one. Hidden, it leaves the commits alone. */
export function HistoryFiles({ projectId, files, shown, onOpenVisualizer, children }: {
    projectId: string;
    files: CachedFetch<ProjectFiles>;
    shown: boolean;
    onOpenVisualizer: OpenVisualizer;
    /** The commits. They stay mounted, so nothing chosen in them is lost. */
    children: ReactNode;
}) {
    const [params, setParams] = useSearchParams();
    const listing = files.data;
    const chosen = params.get("file") ?? params.get("folder");
    const selected = listing && chosen ? inProject(listing.folder, chosen) : null;

    const select = (path: string | null, kind: "file" | "folder" = "file") => setParams((current) => {
        const next = new URLSearchParams(current);
        next.delete("file");
        next.delete("folder");
        if (path && listing) next.set(kind, inRepository(listing.folder, path));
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
                    {files.error && <p role="alert" className="text-sm text-destructive">{files.error}</p>}
                    {!listing && !files.error && <Skeleton className="h-full w-full" />}
                    {listing && (
                        <div className="flex min-h-0 flex-1 flex-col gap-2">
                            <FolderPath listing={listing} busy={files.busy} onChoose={startFrom} />
                            <ProjectFileList key={listing.folder} listing={listing} selected={selected} onSelect={select} />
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
                        onOpenVisualizer={onOpenVisualizer}
                        onClear={() => select(null)}
                    />
                )}
                {children}
            </div>
        </div>
    );
}
