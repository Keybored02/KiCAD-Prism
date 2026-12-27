import { ExternalLink } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { Comment } from "@/types/comments";

/** The page as it is, on the commit the thread was written on. */
function creationHref(commit: string): string {
    const url = new URL(window.location.href);
    url.searchParams.set("commit", commit);
    return url.toString();
}

/** "+2 on SCH": the open threads about the same component in the other view. Opens the first. */
function LinkedBadge({ comment, linked, onOpen }: {
    comment: Comment;
    linked: readonly Comment[];
    onOpen: (comment: Comment) => void;
}) {
    const [short, long] = comment.context === "SCH" ? ["PCB", "board"] : ["SCH", "schematic"];
    const count = linked.length === 1 ? "1 open comment" : `${linked.length} open comments`;
    return (
        <Badge variant="secondary" asChild className="cursor-pointer gap-2 hover:bg-secondary/80">
            <button type="button" title={`${count} on ${comment.elementRef} on the ${long}`} onClick={() => onOpen(linked[0])}>
                +{linked.length} on {short}
                <ExternalLink data-icon="inline-end" aria-hidden />
            </button>
        </Badge>
    );
}

/** Where a thread leads: the same component in the other view, and the revision it was written on. */
export function ThreadLinks({ comment, linked, onOpenLinked, onReattach }: {
    comment: Comment;
    linked?: readonly Comment[];
    onOpenLinked: (comment: Comment) => void;
    /** Set when the thread lost its place and the reader may give it another. */
    onReattach?: (comment: Comment) => Promise<void>;
}) {
    const commit = comment.anchor?.commit;
    if (!linked && !commit && !onReattach) return null;
    return (
        <div className="flex flex-wrap items-center gap-2 px-3 pb-2 text-xs">
            {linked && <LinkedBadge comment={comment} linked={linked} onOpen={onOpenLinked} />}
            {commit && <a className="text-primary underline" href={creationHref(commit)}>Creation revision</a>}
            {onReattach && (
                <button type="button" className="text-primary underline"
                    onClick={() => void onReattach(comment)}>Reattach to selected object</button>
            )}
        </div>
    );
}
