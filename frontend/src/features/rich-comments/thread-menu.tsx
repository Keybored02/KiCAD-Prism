import { useRef } from "react";
import { ArrowUpRight, History, MoreHorizontal, Pencil, Quote, RefreshCw, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { providerName } from "@/features/code-hosts/code-host-meta";
import type { Comment } from "@/types/comments";

/** The page as it is, on the commit the thread was written on. */
function creationHref(commit: string): string {
    const url = new URL(window.location.href);
    url.searchParams.set("commit", commit);
    return url.toString();
}

/** What a reader does with a thread now and then. An action that is not given is not theirs, and has no entry. */
export function ThreadMenu({ thread, onQuote, onEdit, onPromote, onRetrySync, onDelete }: {
    thread: Comment;
    onQuote?: () => void;
    onEdit?: () => void;
    onPromote?: () => void;
    onRetrySync?: () => void;
    onDelete?: () => void;
}) {
    // The menu gives the focus back to its button, which would take it from the editor an entry opened.
    const opensEditor = useRef(false);
    const commit = thread.scope === "comparison" ? null : thread.anchor?.commit;
    const provider = thread.tracker?.provider;
    const about = Boolean(commit || onPromote || onRetrySync);
    const write = Boolean(onQuote || onEdit);
    if (!about && !write && !onDelete) return null;
    const editor = (action: () => void) => () => {
        opensEditor.current = true;
        action();
    };
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-xs" aria-label="Thread actions" title="Thread actions"><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
                align="end"
                className="w-52"
                onCloseAutoFocus={(event) => {
                    if (opensEditor.current) event.preventDefault();
                    opensEditor.current = false;
                }}
            >
                {onQuote && <DropdownMenuItem onSelect={editor(onQuote)}><Quote />Quote in reply</DropdownMenuItem>}
                {onEdit && <DropdownMenuItem onSelect={editor(onEdit)}><Pencil />Edit message</DropdownMenuItem>}
                {write && about && <DropdownMenuSeparator />}
                {onPromote && <DropdownMenuItem onSelect={onPromote}><ArrowUpRight />Create {provider ? providerName(provider) : "tracker"} issue</DropdownMenuItem>}
                {onRetrySync && <DropdownMenuItem onSelect={onRetrySync}><RefreshCw />Retry issue sync</DropdownMenuItem>}
                {commit && <DropdownMenuItem asChild><a href={creationHref(commit)}><History />Creation revision</a></DropdownMenuItem>}
                {(write || about) && onDelete && <DropdownMenuSeparator />}
                {onDelete && <DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 />Delete comment</DropdownMenuItem>}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
