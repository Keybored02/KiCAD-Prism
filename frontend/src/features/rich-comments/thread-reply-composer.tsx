import { useState, type RefObject } from "react";
import { Send } from "lucide-react";

import { Button } from "@/components/ui/button";

import { RichComposer, type RichComposerHandle, type RichComposerState } from "./rich-composer";

/** The reply box of a thread. Its text stays here, so typing never renders the thread again. */
export function ThreadReplyComposer({ composerRef, projectId, seed, draft: restored, autoFocus, onDraftChange, onSend, onClose }: {
    composerRef: RefObject<RichComposerHandle>;
    projectId: string;
    seed?: string;
    /** The text the box closed with; it opens on this instead of the seed. */
    draft?: string;
    autoFocus: boolean;
    onDraftChange: (markdown: string) => void;
    /** Resolves to whether the reply was saved. */
    onSend: (markdown: string) => Promise<boolean>;
    onClose: () => void;
}) {
    const [draft, setDraft] = useState<RichComposerState>({ markdown: "", uploading: false });
    const [sending, setSending] = useState(false);
    const canSend = Boolean(draft.markdown) && !draft.uploading && !sending;

    const send = async () => {
        if (!canSend) return;
        setSending(true);
        try {
            if (await onSend(draft.markdown)) onClose();
        } finally {
            setSending(false);
        }
    };

    return (
        <div className="mt-1 flex items-end gap-2">
            <RichComposer
                ref={composerRef}
                projectId={projectId}
                ariaLabel="Reply"
                autoFocus={autoFocus}
                placeholder="Write a reply..."
                initialMarkdown={restored || seed}
                onChange={(state) => {
                    setDraft(state);
                    onDraftChange(state.markdown);
                }}
                onSubmit={() => void send()}
                onCancel={onClose}
                disabled={sending}
                minHeightClassName="min-h-16"
                className="min-w-0 flex-1"
            />
            <Button size="icon" className="mb-0.5 size-8 shrink-0" disabled={!canSend} onClick={() => void send()} aria-label="Send reply">
                <Send />
            </Button>
        </div>
    );
}
