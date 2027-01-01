import type { Comment } from "@/types/comments";

type ThreadTracker = NonNullable<Comment["tracker"]>;

/** What keeps the issue and the thread apart, if anything does. */
export function syncNote({ linkState, syncState }: ThreadTracker): { text: string; failed: boolean; icon?: boolean } | null {
    if (linkState === "deleted") return { text: "Issue deleted", failed: true };
    if (linkState === "transferred") return { text: "Issue moved", failed: true };
    if (linkState !== "linked") return { text: "No access", failed: true };
    if (syncState === "failed" || syncState === "quarantine") return { text: "Sync failed", failed: true, icon: true };
    return syncState === "pending" || syncState === "sent" ? { text: "Syncing", failed: false } : null;
}

/** The thread and its issue differ, and someone has to look at it. */
export function issueOutOfStep(tracker: Comment["tracker"]): boolean {
    return Boolean(tracker?.linkState && syncNote(tracker)?.failed);
}
