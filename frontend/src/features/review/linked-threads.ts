import type { Comment, CommentContext } from "@/types/comments";

/** A pin or a pad names its component only, so they link through it. */
const PART_TYPES: ReadonlySet<string> = new Set(["symbol", "pin", "footprint", "pad"]);

/** The component a thread is about, or null: a net, a sheet and a free point have none. */
function componentOf(comment: Comment): string | null {
    if (!comment.elementRef || !PART_TYPES.has(comment.elementType ?? "")) return null;
    // Not annotated yet: "R?" is any resistor.
    return comment.elementRef.includes("?") ? null : comment.elementRef;
}

/** For each thread on a component, the open threads about the same one in the other view, in the order of the list. */
export function linkedThreads(comments: readonly Comment[]): ReadonlyMap<string, readonly Comment[]> {
    const open = new Map<string, Record<CommentContext, Comment[]>>();
    for (const comment of comments) {
        const component = componentOf(comment);
        if (!component || comment.status !== "OPEN") continue;
        const entry = open.get(component) ?? { SCH: [], PCB: [] };
        entry[comment.context].push(comment);
        open.set(component, entry);
    }
    const linked = new Map<string, readonly Comment[]>();
    for (const comment of comments) {
        const component = componentOf(comment);
        const others = component ? open.get(component)?.[comment.context === "SCH" ? "PCB" : "SCH"] : undefined;
        if (others?.length) linked.set(comment.id, others);
    }
    return linked;
}
