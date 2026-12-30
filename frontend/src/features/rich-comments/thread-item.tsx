import { memo, useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle, Circle, Reply } from "lucide-react";

import { CommentAuthorKindBadge } from "@/components/comment-author-kind-badge";
import { ChangesSinceCommentLink, type ChangesSinceComment } from "@/components/file-history";
import { CommentSeverityBadge } from "@/components/comment-severity-badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { isCardClick } from "@/features/review/card-click";
import { threadExcerpt } from "@/features/review/thread-excerpt";
import { ThreadIssue } from "@/features/review/thread-issue";
import { issueOutOfStep } from "@/features/review/thread-issue-state";
import { LinkedBadge } from "@/features/review/thread-links";
import { formatDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import type { Comment } from "@/types/comments";

import { quoteMarkdown } from "./quote";
import { ReactionBar } from "./reactions";
import { ThreadMenu } from "./thread-menu";
import { ThreadMessage } from "./thread-message";
import { ThreadReplies } from "./thread-replies";
import { ThreadReplyComposer } from "./thread-reply-composer";
import type { ThreadDrafts } from "./use-open-thread";
import { useReplyBox } from "./use-reply-box";

interface ThreadProps {
    projectId: string;
    thread: Comment;
    unread?: boolean;
    /** Why the thread has no place on this revision. */
    warning?: string | null;
    /** Its sheet or board changed after it. */
    changedSince?: ChangesSinceComment;
    /** Open threads about the same component in the other view. */
    linked?: readonly Comment[];
    /** The reader may write in this project. */
    canModify: boolean;
    drafts: ThreadDrafts;
    /** Opens the thread and shows its place in the design. */
    onOpen: (thread: Comment) => void;
    onClose: () => void;
    onResolve: (thread: Comment, resolved: boolean) => void;
    /** Resolves to whether the reply was saved. */
    onReply: (thread: Comment, markdown: string) => Promise<boolean>;
    onDelete?: (commentId: string) => Promise<void>;
    onOpenLinked?: (thread: Comment) => void;
    onReattach?: (thread: Comment) => Promise<void>;
    onPromote?: (commentId: string) => Promise<void>;
    onRetrySync?: (commentId: string) => Promise<void>;
    onShareReply?: (commentId: string, replyId: string) => Promise<void>;
}

/** A thread in the panel beside a design: a row of the list, and the whole discussion once it is open. */
export const ThreadItem = memo(function ThreadItem({ open, ...props }: ThreadProps & { open: boolean }) {
    return open ? <OpenThread {...props} /> : <ThreadRow {...props} />;
});

function UnreadDot() {
    return <span className="mr-1.5 inline-block size-2 shrink-0 rounded-full bg-primary align-middle" role="img" aria-label="New activity" />;
}

function ThreadRow({ thread, unread, warning, onOpen }: ThreadProps) {
    const replies = thread.replies.length;
    const about = [
        thread.elementRef,
        thread.author,
        replies > 0 && (replies === 1 ? "1 reply" : `${replies} replies`),
        thread.status === "RESOLVED" && "Resolved",
    ].filter(Boolean).join(" · ");
    return (
        // react-doctor-disable-next-line no-static-element-interactions - a larger target for the button in it, which the keyboard uses
        <div
            onClick={(event) => {
                if (isCardClick(event)) onOpen(thread);
            }}
            className={cn("cursor-pointer px-3 py-2 transition-colors hover:bg-muted/30", thread.status === "RESOLVED" && "opacity-70")}
        >
            <button
                type="button"
                aria-expanded="false"
                className="line-clamp-2 w-full break-words rounded text-left text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onOpen(thread)}
            >
                {unread && <UnreadDot />}
                {threadExcerpt(thread)}
            </button>
            <div className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                <CommentSeverityBadge severity={thread.severity ?? "info"} commentClass={thread.commentClass ?? "general"} />
                <span className="truncate">{about}</span>
                <CommentAuthorKindBadge authorKind={thread.authorKind} authorClientId={thread.authorClientId} authorClientName={thread.authorClientName} />
            </div>
            {warning && <p className="mt-1 text-xs text-warning">{warning}</p>}
            {issueOutOfStep(thread.tracker) && <div className="mt-1 flex min-w-0 gap-1.5"><ThreadIssue tracker={thread.tracker} /></div>}
        </div>
    );
}

/** The reply box of the open thread. What is typed outlives the thread, which closes when another one opens. */
function useKeptReplyBox(threadId: string, drafts: ThreadDrafts) {
    // The Map changes with every key pressed, and only what it held at first matters here.
    const [kept] = useState(() => drafts.get(threadId));
    const box = useReplyBox(kept?.open);
    // A box brought back must not take the focus from where the reader is.
    const [restored, setRestored] = useState(Boolean(kept?.open));
    const { open, quote, toggle, close } = box;
    // A closed box keeps no draft: it was sent or cancelled.
    const keep = useCallback((text: string) => {
        drafts.set(threadId, { open: true, text });
    }, [drafts, threadId]);
    return {
        ...box,
        keep,
        restored,
        draft: restored ? kept?.text : undefined,
        quote: useCallback((markdown: string) => {
            setRestored(false);
            quote(markdown);
        }, [quote]),
        toggle: useCallback(() => {
            setRestored(false);
            if (open) drafts.delete(threadId);
            else keep("");
            toggle();
        }, [drafts, keep, open, threadId, toggle]),
        close: useCallback(() => {
            drafts.delete(threadId);
            close();
        }, [close, drafts, threadId]),
    };
}

function OpenThread({
    projectId, thread, warning, changedSince, linked, canModify, drafts, onOpen, onClose, onResolve, onReply, onDelete,
    onOpenLinked, onReattach, onPromote, onRetrySync, onShareReply,
}: ThreadProps) {
    const root = useRef<HTMLDivElement>(null);
    useEffect(() => {
        root.current?.scrollIntoView?.({ block: "nearest" });
    }, []);
    const reply = useKeptReplyBox(thread.id, drafts);
    const [editing, setEditing] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const { permissions, tracker } = thread;
    const resolved = thread.status === "RESOLVED";
    const canInteract = canModify && permissions?.canReply !== false;
    const canResolve = canModify && permissions?.canResolve !== false;
    // The text already names the people it mentions, except in an old comment.
    const mentions = (thread.mentions ?? []).filter((email) => !thread.content.replace(/\\/g, "").includes(email));

    return (
        // react-doctor-disable-next-line no-static-element-interactions - goes back to the thread's place, which its row did for the keyboard
        <div
            ref={root}
            onClick={(event) => {
                if (isCardClick(event)) onOpen(thread);
            }}
            className="cursor-pointer bg-muted/30 px-3 py-2 shadow-[inset_2px_0_0_hsl(var(--primary))]"
        >
            <div className="group/message">
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        aria-expanded="true"
                        className="flex min-w-0 flex-1 items-center rounded text-left text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={onClose}
                    >
                        <span className="mr-1.5 truncate font-medium">{thread.author}</span>
                        <CommentAuthorKindBadge className="mr-1.5" authorKind={thread.authorKind} authorClientId={thread.authorClientId} authorClientName={thread.authorClientName} />
                        <span className="shrink-0">· {formatDate(thread.timestamp)}</span>
                        {thread.elementRef && (
                            <span className="ml-2 min-w-0 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-foreground" title={thread.elementRef}>{thread.elementRef}</span>
                        )}
                    </button>
                    <ThreadMenu
                        thread={thread}
                        onQuote={canInteract ? () => reply.quote(quoteMarkdown(thread.author, thread.content, thread.contentFormat)) : undefined}
                        onEdit={permissions?.canEdit ? () => setEditing(true) : undefined}
                        onPromote={!tracker?.linkState && permissions?.canPublish && onPromote ? () => void onPromote(thread.id) : undefined}
                        onRetrySync={permissions?.canRetry && onRetrySync ? () => void onRetrySync(thread.id) : undefined}
                        onDelete={canModify && permissions?.canDelete !== false && onDelete ? () => setConfirmDelete(true) : undefined}
                    />
                </div>
                <ThreadMessage projectId={projectId} thread={thread} canInteract={canInteract} tools="none" editing={editing} onEditingChange={setEditing} className="my-1.5" />
                <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <CommentSeverityBadge severity={thread.severity ?? "info"} commentClass={thread.commentClass ?? "general"} />
                    {linked && onOpenLinked && <LinkedBadge comment={thread} linked={linked} onOpen={onOpenLinked} />}
                    <ThreadIssue tracker={tracker} />
                    {changedSince && <ChangesSinceCommentLink {...changedSince} />}
                    {mentions.map((email) => <span key={email} className="truncate">@{email}</span>)}
                </div>
                {warning && (
                    <p className="mt-1 text-xs text-warning">
                        {warning}
                        {onReattach && permissions?.canEdit && (
                            <button type="button" className="ml-1.5 text-primary hover:underline" onClick={() => void onReattach(thread)}>Reattach to selected object</button>
                        )}
                    </p>
                )}
            </div>
            <ThreadReplies projectId={projectId} thread={thread} canInteract={canInteract} onQuote={reply.quote} onShareReply={onShareReply} />
            {(canInteract || canResolve || Boolean(thread.reactions?.length)) && (
                <div className="mt-1 flex items-center gap-1">
                    {canInteract && (
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" aria-expanded={reply.open} onClick={reply.toggle}>
                            <Reply />Reply
                        </Button>
                    )}
                    <ReactionBar projectId={projectId} commentId={thread.id} reactions={thread.reactions} canReact={canInteract} />
                    {canResolve && (
                        <Button
                            variant="ghost"
                            size="icon"
                            className={cn("-mr-1.5 ml-auto size-8", resolved ? "text-success" : "text-muted-foreground")}
                            aria-label={resolved ? "Reopen thread" : "Resolve thread"}
                            title={resolved ? "Resolved. Select to reopen" : "Resolve"}
                            onClick={() => onResolve(thread, !resolved)}
                        >
                            {resolved ? <CheckCircle className="size-5" /> : <Circle className="size-5" />}
                        </Button>
                    )}
                </div>
            )}
            {reply.open && canInteract && (
                <ThreadReplyComposer
                    composerRef={reply.ref}
                    projectId={projectId}
                    seed={reply.seed}
                    draft={reply.draft}
                    autoFocus={!reply.restored}
                    onDraftChange={reply.keep}
                    onSend={(markdown) => onReply(thread, markdown)}
                    onClose={reply.close}
                />
            )}
            {onDelete && (
                <ConfirmDialog
                    open={confirmDelete}
                    onOpenChange={setConfirmDelete}
                    title="Delete comment"
                    description="This removes the comment and its replies from the review thread. It cannot be undone."
                    confirmLabel="Delete comment"
                    onConfirm={() => {
                        setConfirmDelete(false);
                        void onDelete(thread.id);
                    }}
                />
            )}
        </div>
    );
}
