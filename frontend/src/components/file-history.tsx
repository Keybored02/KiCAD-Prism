import { useState } from "react";
import { History, X } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { projectCommitFileUrl } from "./documentation-links";
import { FileDialog } from "./file-dialog";
import { historyFileOpenAction } from "./history-file-open";

/** The file's commit, as the file history API lists it. */
export interface FileHistoryEntry {
    full_hash: string;
    /** The file's name in this commit. */
    path?: string;
    removed?: boolean;
}

export interface FileHistoryLink {
    commit: string;
    old: string;
    new: string;
    reason: "renamed" | "kicad5" | "restored" | "same_content" | "probable";
}

export interface FileHistory {
    /** The file's name at the revision shown. */
    path: string;
    links: FileHistoryLink[];
    in_other_project: boolean;
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The address of a file's history, in the page the reader is on. */
function fileHistorySearch(search: string, path: string): string {
    const params = new URLSearchParams(search);
    params.set("section", "history");
    params.set("file", path);
    return `?${params}`;
}

/** Opens a file's history. ``path`` starts from the top of the repository. */
export function FileHistoryButton({ path, size = "icon-sm" }: { path: string; size?: "icon-sm" | "icon-xs" }) {
    const { search } = useLocation();
    return (
        <Button asChild size={size} variant="ghost">
            <Link to={fileHistorySearch(search, path)} title="File history" aria-label={`File history of ${baseName(path)}`}>
                <History />
            </Link>
        </Button>
    );
}

export function FileHistoryHeading({ path, onClear }: { path: string; onClear: () => void }) {
    return (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
            <div className="flex min-w-0 items-center gap-2 text-sm">
                <History className="size-4 shrink-0 text-muted-foreground" />
                <span className="font-semibold">File history</span>
                <span className="min-w-0 break-all font-mono text-xs text-muted-foreground">{path}</span>
            </div>
            <Button variant="ghost" size="sm" onClick={onClear}>
                <X />
                Show all commits
            </Button>
        </div>
    );
}

function linkText({ old, reason }: FileHistoryLink): string {
    switch (reason) {
        case "renamed": return `Renamed from ${old}`;
        case "kicad5": return `Was ${old} in KiCad 5`;
        case "restored": return "Added again after it was deleted";
        case "same_content": return `Same content as ${old}, deleted earlier`;
        case "probable": return `Maybe ${old}, deleted in this commit`;
    }
}

/** What happened to the file in one commit: the name it had, where that came from, and the file itself. */
export function FileHistoryNote({ projectId, revision, entry, history }: {
    projectId: string;
    /** The revision the history is of. */
    revision: string | null;
    entry: FileHistoryEntry;
    history: FileHistory;
}) {
    const path = entry.path ?? history.path;
    const link = history.links.find((item) => item.commit === entry.full_hash && item.new === path);
    const query = new URLSearchParams({ path: history.path, commit: entry.full_hash });
    if (revision) query.set("ref", revision);
    const url = `/api/projects/${projectId}/file-history/content?${query}`;
    const action = historyFileOpenAction(path, true);
    const opens = action === "browser";
    const [reading, setReading] = useState(false);
    const linkClass = "rounded text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
    return (
        <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {path !== history.path && <span className="break-all font-mono">{path}</span>}
            {link && <span className="break-all">{linkText(link)}</span>}
            {link?.reason === "probable" && (
                <Badge variant="warning" title="Git does not say what this file was before. This is the best match.">
                    Probable link
                </Badge>
            )}
            {entry.removed && <span>Deleted or renamed here</span>}
            {!entry.removed && action === "dialog" && (
                <button type="button" className={linkClass} onClick={() => setReading(true)}>Open file</button>
            )}
            {reading && (
                <FileDialog
                    path={path}
                    fileUrl={(file) => file === path ? url : projectCommitFileUrl(projectId, entry.full_hash, file, revision)}
                    onClose={() => setReading(false)}
                />
            )}
            {!entry.removed && action !== "dialog" && (
                <a
                    href={url}
                    {...(opens ? { target: "_blank", rel: "noopener" } : { download: baseName(path) })}
                    className={linkClass}
                >
                    {opens ? "Open file" : "Download file"}
                </a>
            )}
        </div>
    );
}
