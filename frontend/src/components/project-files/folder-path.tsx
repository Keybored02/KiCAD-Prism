import { Fragment } from "react";
import { ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";
import { baseName, foldersAround, type ProjectFiles } from "./file-tree";

/** The folders from the repository to the project. Choosing one lists the files from there. */
export function FolderPath({ listing, busy, onChoose }: {
    listing: ProjectFiles;
    busy: boolean;
    onChoose: (folder: string) => void;
}) {
    const project = listing.project_folder;
    if (!project) return null;
    return (
        <nav aria-label="Folder" aria-busy={busy || undefined} className={cn("flex flex-wrap items-center gap-0.5 text-sm", busy && "opacity-60")}>
            {["", ...foldersAround(project), project].map((folder) => {
                const current = folder === listing.folder;
                return (
                    <Fragment key={folder}>
                        {folder && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
                        <button
                            type="button"
                            aria-current={current ? "location" : undefined}
                            title={folder || "The whole repository"}
                            onClick={() => onChoose(folder)}
                            className={cn(
                                "max-w-full truncate rounded px-1 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                current ? "font-medium" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                            )}
                        >
                            {folder ? baseName(folder) : "Repository"}
                        </button>
                    </Fragment>
                );
            })}
        </nav>
    );
}
