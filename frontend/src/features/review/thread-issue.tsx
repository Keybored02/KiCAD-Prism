import { CircleAlert } from "lucide-react";

import { providerName } from "@/features/code-hosts/code-host-meta";
import { safeUrl } from "@/features/tracker-integration/safe-url";
import { cn } from "@/lib/utils";
import type { Comment } from "@/types/comments";

import { syncNote } from "./thread-issue-state";

/** The issue a thread was published as: its number, which opens it, and whether the two are in step. */
export function ThreadIssue({ tracker }: { tracker: Comment["tracker"] }) {
    if (!tracker?.linkState) return null;
    const url = safeUrl(tracker.externalUrl);
    const number = tracker.externalNumber;
    const name = `${tracker.provider ? providerName(tracker.provider) : "Issue"}${number ? ` #${number}` : ""}`;
    const note = syncNote(tracker);
    return (
        <>
            <span className="flex min-w-0 items-center gap-1 text-xs">
                {url ? (
                    // The row it is in opens the thread.
                    <a href={url} target="_blank" rel="noopener noreferrer" title={`Open ${name}`} onClick={(event) => event.stopPropagation()} className="min-w-0 truncate rounded text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        {name}
                    </a>
                ) : <span className="truncate">{name}</span>}
                {note?.icon && (
                    <span role="img" aria-label={note.text} title={[note.text, tracker.lastError?.message].filter(Boolean).join(": ")} className="shrink-0 text-destructive">
                        <CircleAlert className="size-3.5" />
                    </span>
                )}
            </span>
            {note && !note.icon && (
                <span className={cn("block truncate text-xs", note.failed ? "text-destructive" : "text-muted-foreground")} title={tracker.lastError?.message}>
                    {note.text}
                </span>
            )}
        </>
    );
}
