import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Images, MessageSquare, X } from "lucide-react";
import type { Comment } from "@/types/comments";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useWindowedRows } from "@/lib/use-windowed-rows";
import type { EcadCommentAnchorResolution } from "@/types/ecad-viewer";
import { SnipGallery } from "@/features/rich-comments/snip-gallery";
import { linkedThreads } from "@/features/review/linked-threads";
import { ThreadItem } from "@/features/rich-comments/thread-item";
import { useUnreadThreads } from "@/features/rich-comments/unread";
import { useOpenThread } from "@/features/rich-comments/use-open-thread";

type PanelRow =
    | { kind: "heading"; context: "SCH" | "PCB" }
    | { kind: "thread"; comment: Comment };

interface CommentPanelProps {
    projectId: string;
    comments: Comment[];
    onClose: () => void;
    onResolve: (commentId: string, resolved: boolean) => void;
    onReply: (commentId: string, content: string) => Promise<boolean>;
    onDelete: (commentId: string) => Promise<void>;
    onCommentClick: (comment: Comment) => void;
    /** The reader closed the open thread. */
    onThreadClose?: () => void;
    canModify: boolean;
    highlightedId?: string | null;
    embedded?: boolean;
    anchorStatuses?: Record<string, EcadCommentAnchorResolution>;
    onReattach?: (comment: Comment) => Promise<void>;
    onPromote?: (commentId: string) => Promise<void>;
    onRetrySync?: (commentId: string) => Promise<void>;
    onShareReply?: (commentId: string, replyId: string) => Promise<void>;
}

export function CommentPanel({
    projectId,
    comments,
    onClose,
    onResolve,
    onReply,
    onDelete,
    onCommentClick,
    onThreadClose,
    canModify,
    highlightedId = null,
    embedded = false,
    anchorStatuses = {},
    onReattach,
    onPromote,
    onRetrySync,
    onShareReply,
}: CommentPanelProps) {
    const [filter, setFilter] = useState<"ALL" | "OPEN" | "RESOLVED">("ALL");
    const [view, setView] = useState<"threads" | "snips">("threads");
    const { openId, setOpenId, drafts } = useOpenThread(highlightedId);
    const { isUnread, markSeen } = useUnreadThreads(projectId);
    const openThread = useCallback((comment: Comment) => {
        setOpenId(comment.id);
        markSeen(comment);
        onCommentClick(comment);
    }, [markSeen, onCommentClick, setOpenId]);
    const closeThread = useCallback(() => {
        setOpenId(null);
        onThreadClose?.();
    }, [onThreadClose, setOpenId]);
    const resolveThread = useCallback((comment: Comment, resolved: boolean) => onResolve(comment.id, resolved), [onResolve]);
    const replyToThread = useCallback(async (comment: Comment, markdown: string) => {
        const saved = await onReply(comment.id, markdown);
        if (saved) markSeen(comment);
        return saved;
    }, [markSeen, onReply]);

    const filteredComments = useMemo(
        () => comments.filter((c) => filter === "ALL" || c.status === filter),
        [comments, filter],
    );
    // An open thread is being read, also when it was opened from the design and when a reply arrives in it.
    const reading = view === "threads" ? filteredComments.find((comment) => comment.id === openId) : undefined;
    useEffect(() => {
        if (reading && isUnread(reading)) markSeen(reading);
    }, [isUnread, markSeen, reading]);
    // A thread picked on the design shows here, whatever the list was showing.
    const [lastRequested, setLastRequested] = useState(highlightedId);
    if (lastRequested !== highlightedId) {
        setLastRequested(highlightedId);
        if (highlightedId) setView("threads");
        if (highlightedId && !filteredComments.some((comment) => comment.id === highlightedId)) setFilter("ALL");
    }
    // Of every thread, whatever the filter: the other view may be the one filtered out.
    const linked = useMemo(() => linkedThreads(comments), [comments]);
    const openLinked = useCallback((comment: Comment) => {
        // A thread the filter hides could not be shown.
        setFilter((current) => (current === "RESOLVED" ? "ALL" : current));
        openThread(comment);
    }, [openThread]);
    // Context headings and their threads as one flat list, so a long panel
    // renders only the rows near the viewport.
    const rows = useMemo(() => {
        const flat: PanelRow[] = [];
        for (const context of ["SCH", "PCB"] as const) {
            const group = filteredComments.filter((c) => c.context === context);
            if (!group.length) continue;
            flat.push({ kind: "heading", context });
            for (const comment of group) flat.push({ kind: "thread", comment });
        }
        return flat;
    }, [filteredComments]);

    return (
        <div
            className={cn(
                "flex h-full flex-col bg-background",
                embedded ? "w-full" : "z-50 w-80 border-l shadow-xl",
            )}
        >
            {!embedded && (
            <div className="flex items-center justify-between border-b p-4">
                <div className="flex items-center gap-2">
                    <MessageSquare className="h-5 w-5" />
                    <h2 className="font-semibold">Comments</h2>
                    <Badge variant="secondary" className="bg-muted text-muted-foreground">
                        {comments.length}
                    </Badge>
                </div>
                <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close comments panel">
                    <X className="h-4 w-4" />
                </Button>
            </div>
            )}

            <div className="flex gap-2 border-b bg-muted/30 p-2">
                {(["ALL", "OPEN", "RESOLVED"] as const).map((value) => (
                    <button
                        key={value}
                        type="button"
                        onClick={() => {
                            setFilter(value);
                            setView("threads");
                        }}
                        className={`rounded-full px-3 py-1 text-xs transition-colors ${
                            view === "threads" && filter === value
                                ? "bg-primary font-medium text-primary-foreground"
                                : "bg-transparent text-muted-foreground hover:bg-muted"
                        }`}
                    >
                        {value === "ALL" ? "All" : value === "OPEN" ? "Open" : "Resolved"}
                    </button>
                ))}
                <button
                    type="button"
                    onClick={() => setView(view === "snips" ? "threads" : "snips")}
                    aria-pressed={view === "snips"}
                    className={`ml-auto inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs transition-colors ${
                        view === "snips"
                            ? "bg-primary font-medium text-primary-foreground"
                            : "bg-transparent text-muted-foreground hover:bg-muted"
                    }`}
                >
                    <Images className="h-3 w-3" />
                    Snips
                </button>
            </div>

            <ScrollArea className={cn("themed-scrollbar flex-1", view === "snips" && "p-4")}>
                <div>
                    {view === "snips" ? (
                        <SnipGallery
                            projectId={projectId}
                            comments={comments}
                            onOpenThread={(comment) => {
                                setView("threads");
                                openThread(comment);
                            }}
                        />
                    ) : filteredComments.length === 0 ? (
                        <div className="py-8 text-center text-sm text-muted-foreground">
                            No comments found.
                        </div>
                    ) : (
                        <WindowedThreadRows
                            rows={rows}
                            openId={openId}
                            renderThread={(comment) => (
                                <ThreadItem
                                    projectId={projectId}
                                    thread={comment}
                                    open={openId === comment.id}
                                    unread={isUnread(comment)}
                                    warning={anchorWarning(comment, anchorStatuses[comment.id])}
                                    linked={linked.get(comment.id)}
                                    canModify={canModify}
                                    drafts={drafts}
                                    onOpen={openThread}
                                    onClose={closeThread}
                                    onResolve={resolveThread}
                                    onReply={replyToThread}
                                    onDelete={onDelete}
                                    onOpenLinked={openLinked}
                                    onReattach={onReattach}
                                    onPromote={onPromote}
                                    onRetrySync={onRetrySync}
                                    onShareReply={onShareReply}
                                />
                            )}
                        />
                    )}
                </div>
            </ScrollArea>
        </div>
    );
}

const UNRESOLVED: Record<string, string> = {
    unpinned: "Not pinned to a commit",
    outside_history: "Outside this revision's history",
    ambiguous_merge: "Two branch attachments conflict",
    coordinate_review: "Area needs review on this revision",
};

/** Why a thread has no sure place on the revision on screen. */
function anchorWarning(comment: Comment, status?: EcadCommentAnchorResolution): string | null {
    if (comment.anchorResolution?.state === "unresolved") return UNRESOLVED[comment.anchorResolution.reason] ?? "Anchor needs review";
    return status?.state === "missing" ? "Object is missing on this revision" : null;
}

/** The panel's headings and threads, rendering only those near the viewport once the list is long. */
function WindowedThreadRows({ rows, openId, renderThread }: {
    rows: PanelRow[];
    /** The open thread: rendered wherever it is in the list, and it scrolls itself into view. */
    openId: string | null;
    renderThread: (comment: Comment) => ReactNode;
}) {
    const listRef = useRef<HTMLDivElement>(null);
    const open = openId ? rows.findIndex((row) => row.kind === "thread" && row.comment.id === openId) : -1;
    const shown = useWindowedRows(rows.length, listRef, open);
    return (
        <div ref={listRef}>
            {shown.before > 0 ? <div aria-hidden="true" style={{ height: shown.before }} /> : null}
            {rows.slice(shown.start, shown.end).map((row) => (row.kind === "heading" ? (
                <div key={`heading:${row.context}`} data-row className="border-b bg-muted/30 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                    {row.context === "SCH" ? "Schematic" : "PCB Layout"}
                </div>
            ) : (
                <div key={row.comment.id} data-row data-thread={row.comment.id} className="border-b">
                    {renderThread(row.comment)}
                </div>
            )))}
            {shown.after > 0 ? <div aria-hidden="true" style={{ height: shown.after }} /> : null}
        </div>
    );
}
