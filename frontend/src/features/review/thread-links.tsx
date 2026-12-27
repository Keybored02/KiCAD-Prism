import { ExternalLink } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { Comment } from "@/types/comments";

/** "+2 on SCH": the open threads about the same component in the other view. Opens the first. */
export function LinkedBadge({ comment, linked, onOpen }: {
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
