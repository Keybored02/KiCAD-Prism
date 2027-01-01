import { Check, ChevronDown } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { fetchJson } from "@/lib/api";
import { useServerState } from "@/lib/server-state";
import { cn } from "@/lib/utils";

interface SiblingBoard {
    id: string;
    name: string;
    folder: string;
    at_commit: boolean;
}

/** What still makes sense on another board: where the user is, not what they had open there. */
const KEPT = ["section", "tab"];

function boardUrl(board: SiblingBoard, current: URLSearchParams): string {
    const next = new URLSearchParams();
    for (const key of board.at_commit ? [...KEPT, "branch", "commit"] : KEPT) {
        const value = current.get(key);
        if (value) next.set(key, value);
    }
    return next.size ? `/project/${board.id}?${next}` : `/project/${board.id}`;
}

/**
 * The project's name. It opens a menu when the user can see other boards of the
 * same repository. `revision` is the commit picked on the page, by itself or
 * through a branch, and null when the page is on the default branch.
 */
export function BoardSwitcher({ projectId, name, revision }: {
    projectId: string;
    name: string;
    revision: string | null;
}) {
    const [searchParams] = useSearchParams();
    const query = revision ? `?${new URLSearchParams({ commit: revision })}` : "";
    const { data } = useServerState(
        ["project", projectId, "siblings", revision],
        (signal) => fetchJson<{ boards: SiblingBoard[] }>(
            `/api/projects/${projectId}/siblings${query}`,
            { signal },
            "Failed to load the boards of this repository",
        ),
        { keepPrevious: true },
    );
    const boards = data?.boards ?? [];
    if (boards.length < 2) return name;

    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                title="Boards in this repository"
                className="flex max-w-full items-center gap-1 rounded text-left transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
                <span className="truncate">{name}</span>
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="themed-scrollbar max-h-[60vh] max-w-[min(32rem,calc(100vw-2rem))] overflow-y-auto">
                <DropdownMenuLabel>Boards in this repository</DropdownMenuLabel>
                {boards.map((board) => (
                    <DropdownMenuItem key={board.id} asChild>
                        <Link
                            to={boardUrl(board, searchParams)}
                            aria-current={board.id === projectId ? "page" : undefined}
                            onClick={(event) => {
                                if (board.at_commit || event.ctrlKey || event.metaKey || event.shiftKey) return;
                                toast.info(`${board.name} is not in the revision you were viewing. This is its latest version.`);
                            }}
                        >
                            <Check className={cn(board.id !== projectId && "invisible")} />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate">{board.name}</span>
                                <span className="block truncate text-xs text-muted-foreground">
                                    {board.folder || "Repository root"}
                                    {!board.at_commit && " · not in this revision, opens the latest"}
                                </span>
                            </span>
                        </Link>
                    </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
