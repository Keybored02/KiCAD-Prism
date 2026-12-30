import { useState } from "react";
import { ChevronUp } from "lucide-react";

import { CommentAuthorKindBadge } from "@/components/comment-author-kind-badge";
import { Button } from "@/components/ui/button";
import { ReplyTrackerState } from "@/features/tracker-integration/reply-tracker-state";
import { formatDate } from "@/lib/format-date";
import type { Comment } from "@/types/comments";

import { ThreadMessage } from "./thread-message";

/** The last replies of a long thread are the ones being discussed. */
const SHOWN = 3;

export function ThreadReplies({ projectId, thread, canInteract, onQuote, onShareReply }: {
    projectId: string;
    thread: Comment;
    canInteract: boolean;
    onQuote: (markdown: string) => void;
    onShareReply?: (commentId: string, replyId: string) => Promise<void>;
}) {
    const [all, setAll] = useState(false);
    const hidden = all ? 0 : Math.max(0, thread.replies.length - SHOWN);
    const earlier = hidden === 1 ? "Show 1 earlier reply" : `Show ${hidden} earlier replies`;
    if (!thread.replies.length) return null;
    return (
        <div className="mt-2 space-y-2">
            {hidden > 0 && (
                <Button variant="ghost" size="sm" className="-ml-2 h-6 gap-1 px-2 text-xs text-muted-foreground" aria-label={earlier} title={earlier} onClick={() => setAll(true)}>
                    <ChevronUp />{hidden}
                </Button>
            )}
            {thread.replies.slice(hidden).map((reply) => (
                <div key={reply.id ?? `${reply.timestamp}-${reply.author}-${reply.content}`} className="border-l-2 pl-2">
                    <div className="flex min-w-0 items-center gap-1.5 pr-24 text-xs text-muted-foreground">
                        <span className="truncate font-medium">{reply.author}</span>
                        <CommentAuthorKindBadge authorKind={reply.authorKind} authorClientId={reply.authorClientId} authorClientName={reply.authorClientName} />
                        <span className="shrink-0">· {formatDate(reply.timestamp)}</span>
                    </div>
                    <ThreadMessage projectId={projectId} thread={thread} reply={reply} canInteract={canInteract} onQuote={onQuote} tools="hover" />
                    <ReplyTrackerState
                        reply={reply}
                        provider={thread.tracker?.provider}
                        onShare={onShareReply ? (replyId) => onShareReply(thread.id, replyId) : undefined}
                    />
                </div>
            ))}
        </div>
    );
}
