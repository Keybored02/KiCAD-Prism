import { useCallback, useRef, useState } from "react";
import { Download, MessageSquare, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { fetchApi, readApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { Comment, CommentContext } from "@/types/comments";
import { ThreadItem } from "@/features/rich-comments/thread-item";
import { ThreadUpdateContext } from "@/features/rich-comments/thread-updates";
import { useOpenThread } from "@/features/rich-comments/use-open-thread";
import {
    RichComposer,
    type RichComposerHandle,
    type RichComposerState,
} from "@/features/rich-comments/rich-composer";

const EMPTY_DRAFT: RichComposerState = { markdown: "", uploading: false };

export function discussionReportUrl(projectId: string, base: string, compare: string, domain: CommentContext): string {
    const query = new URLSearchParams({ base, compare, domain });
    return `/api/projects/${encodeURIComponent(projectId)}/comparison-comments/report?${query}`;
}

interface DiscussionAnchor {
    id: string;
    label: string;
    page?: string | null;
}

interface ComparisonDiscussionRailProps {
    projectId: string;
    base: string;
    compare: string;
    domain: CommentContext;
    anchor: DiscussionAnchor | null;
    comments: Comment[];
    /** The thread a link or the review list opened. */
    highlightedId?: string | null;
    /** Shows the change a thread is about. */
    onOpenThread: (thread: Comment) => void;
    canComment: boolean;
    onCommentsChange: (comments: Comment[]) => void;
    onClose: () => void;
    embedded?: boolean;
}

export function ComparisonDiscussionRail({
    projectId,
    base,
    compare,
    domain,
    anchor,
    comments,
    highlightedId = null,
    onOpenThread,
    canComment,
    onCommentsChange,
    onClose,
    embedded = false,
}: ComparisonDiscussionRailProps) {
    const [error, setError] = useState<string | null>(null);
    const commentsRef = useCommittedRef(comments);

    const appendThread = useCallback((created: Comment) => {
        onCommentsChange([...commentsRef.current, created]);
    }, [commentsRef, onCommentsChange]);

    const resolveThread = useCallback(async (comment: Comment, resolved: boolean) => {
        try {
            const response = await fetchApi(`/api/projects/${projectId}/comments/${comment.id}`, {
                method: "PATCH",
                body: JSON.stringify({
                    status: resolved ? "RESOLVED" : "OPEN",
                }),
            });
            if (!response.ok) {
                setError(await readApiError(response, "Failed to update discussion"));
                return;
            }
            const updated = (await response.json()) as Comment;
            onCommentsChange(commentsRef.current.map((item) => item.id === updated.id ? updated : item));
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : "Failed to update discussion");
        }
    }, [commentsRef, onCommentsChange, projectId]);

    /**
     * Issue actions queue forge work; the comment stream refreshes this rail
     * when the worker links the issue, so only a returned thread is applied.
     */
    const trackerAction = useCallback(async (path: string, fallback: string) => {
        setError(null);
        try {
            const response = await fetchApi(`/api/projects/${projectId}/comments/${path}`, { method: "POST" });
            if (!response.ok) throw new Error(await readApiError(response, fallback));
            const payload = (await response.json()) as Partial<Comment>;
            if (payload.id && Array.isArray(payload.replies)) {
                onCommentsChange(commentsRef.current.map((item) => item.id === payload.id ? payload as Comment : item));
            }
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : fallback);
        }
    }, [commentsRef, onCommentsChange, projectId]);

    const applyThread = useCallback((updated: Comment) => {
        onCommentsChange(commentsRef.current.map((item) => item.id === updated.id ? updated : item));
    }, [commentsRef, onCommentsChange]);

    const promote = useCallback((id: string) => trackerAction(`${id}/promote`, "Failed to create issue"), [trackerAction]);
    const retrySync = useCallback((id: string) => trackerAction(`${id}/tracker/retry`, "Failed to retry issue sync"), [trackerAction]);
    const shareReply = useCallback((id: string, replyId: string) => trackerAction(
        `${id}/replies/${replyId}/share`, "Failed to share reply",
    ), [trackerAction]);

    const reply = useCallback(async (comment: Comment, markdown: string) => {
        try {
            const response = await fetchApi(`/api/projects/${projectId}/comments/${comment.id}/replies`, {
                method: "POST",
                body: JSON.stringify({ content: markdown, contentFormat: "md" }),
            });
            if (!response.ok) throw new Error(await readApiError(response, "Failed to add reply"));
            applyThread(((await response.json()) as { comment: Comment }).comment);
            return true;
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : "Failed to add reply");
            return false;
        }
    }, [applyThread, projectId]);

    const { openId, setOpenId, drafts } = useOpenThread(highlightedId);
    const openThread = useCallback((thread: Comment) => {
        setOpenId(thread.id);
        onOpenThread(thread);
    }, [onOpenThread, setOpenId]);
    const closeThread = useCallback(() => setOpenId(null), [setOpenId]);

    return (
        <ThreadUpdateContext.Provider value={applyThread}>
        <aside
            className={cn(
                "flex h-full flex-col bg-background",
                embedded
                    ? "w-full"
                    : "w-80 shrink-0 border-l max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-30 max-lg:shadow-xl",
            )}
        >
            {!embedded && (
            <div className="flex items-center justify-between border-b px-3 py-2">
                <div className="flex items-center gap-2">
                    <MessageSquare className="h-4 w-4" />
                    <span className="text-sm font-semibold">Comments</span>
                    <span className="rounded-full bg-muted px-1.5 text-[10px]">
                        {comments.filter((comment) => comment.status === "OPEN").length}
                    </span>
                </div>
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onClose}>
                    <X className="h-3.5 w-3.5" />
                    <span className="sr-only">Close discussion</span>
                </Button>
            </div>
            )}

            <div className="themed-scrollbar min-h-0 flex-1 overflow-auto">
                {comments.length > 0 && (
                    <a
                        href={discussionReportUrl(projectId, base, compare, domain)}
                        download
                        className="flex items-center justify-end gap-1 border-b px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
                    >
                        <Download className="h-3 w-3" />
                        Download discussion (Markdown + snips)
                    </a>
                )}
                {!comments.length && (
                    <p className="py-8 text-center text-xs text-muted-foreground">
                        No discussion threads for this comparison yet.
                    </p>
                )}
                {comments.map((comment) => (
                    <div key={comment.id} className="border-b">
                        <ThreadItem
                            projectId={projectId}
                            thread={comment}
                            open={openId === comment.id}
                            canModify={canComment}
                            drafts={drafts}
                            onOpen={openThread}
                            onClose={closeThread}
                            onResolve={resolveThread}
                            onReply={reply}
                            onPromote={promote}
                            onRetrySync={retrySync}
                            onShareReply={shareReply}
                        />
                    </div>
                ))}
            </div>

            {canComment && (
                <NewThreadComposer
                    projectId={projectId}
                    base={base}
                    compare={compare}
                    domain={domain}
                    anchor={anchor}
                    error={error}
                    onError={setError}
                    onCreated={appendThread}
                />
            )}
        </aside>
        </ThreadUpdateContext.Provider>
    );
}

/** Isolated composer so keystrokes never re-render the discussion thread list. */
function NewThreadComposer({
    projectId,
    base,
    compare,
    domain,
    anchor,
    error,
    onError,
    onCreated,
}: {
    projectId: string;
    base: string;
    compare: string;
    domain: CommentContext;
    anchor: DiscussionAnchor | null;
    error: string | null;
    onError: (message: string | null) => void;
    onCreated: (comment: Comment) => void;
}) {
    const [draft, setDraft] = useState<RichComposerState>(EMPTY_DRAFT);
    const draftRef = useRef<RichComposerHandle>(null);
    const [busy, setBusy] = useState(false);

    const createThread = async () => {
        if (!draft.markdown || draft.uploading) return;
        setBusy(true);
        onError(null);
        try {
            const response = await fetchApi(`/api/projects/${projectId}/comparison-comments`, {
                method: "POST",
                body: JSON.stringify({
                    baseCommit: base,
                    compareCommit: compare,
                    domain,
                    content: draft.markdown,
                    contentFormat: "md",
                    filePath: anchor?.page ?? undefined,
                    semanticItemId: anchor?.id ?? undefined,
                    semanticItemRef: anchor?.label ?? undefined,
                    anchorKind: anchor ? "group" : "comparison",
                }),
            });
            if (!response.ok) {
                throw new Error(await readApiError(response, "Failed to add discussion"));
            }
            onCreated((await response.json()) as Comment);
            draftRef.current?.clear();
        } catch (caught) {
            onError(caught instanceof Error ? caught.message : "Failed to add discussion");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-2 border-t p-3">
            <div className="text-[10px] text-muted-foreground">
                {anchor ? `New thread on ${anchor.label}` : "New comparison thread"}
            </div>
            <RichComposer
                ref={draftRef}
                projectId={projectId}
                ariaLabel="New discussion"
                placeholder="Add review context… Paste a snip to attach it"
                onChange={setDraft}
                onSubmit={() => void createThread()}
                disabled={busy}
                minHeightClassName="min-h-20"
            />
            {error && <p className="text-[10px] text-destructive">{error}</p>}
            <Button
                size="sm"
                className="w-full"
                disabled={busy || !draft.markdown || draft.uploading}
                onClick={() => void createThread()}
            >
                <Send className="mr-2 h-3.5 w-3.5" />
                Add thread
            </Button>
        </div>
    );
}
