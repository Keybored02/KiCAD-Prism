import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CommentCard } from "./comment-card";
import { CommentPanel } from "./comment-panel";
import { useVisualizerCommentActions } from "./visualizer-comment-actions";
import type { Comment } from "@/types/comments";

const api = vi.hoisted(() => ({
    fetchApi: vi.fn(),
    ifMatch: vi.fn(() => ({})),
    readApiError: vi.fn(async (_res: Response, fallback: string) => fallback),
}));
const toastMock = vi.hoisted(() => ({
    error: vi.fn(),
    success: vi.fn(),
}));
const markSeenMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", () => api);
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/features/rich-comments/unread", () => ({
    useUnreadThreads: () => ({ isUnread: () => false, markSeen: markSeenMock }),
}));
vi.mock("@/features/rich-comments/thread-message", () => ({ ThreadMessage: () => null }));
vi.mock("@/features/rich-comments/rich-composer", () => ({
    RichComposer: ({ initialMarkdown, onChange, ariaLabel, disabled }: {
        initialMarkdown?: string;
        onChange: (state: { markdown: string; uploading: boolean }) => void;
        ariaLabel: string;
        disabled?: boolean;
    }) => (
        <textarea
            aria-label={ariaLabel}
            defaultValue={initialMarkdown ?? ""}
            disabled={disabled}
            onChange={(event) => onChange({ markdown: event.target.value, uploading: false })}
        />
    ),
}));
vi.mock("@/features/rich-comments/snip-gallery", () => ({ SnipGallery: () => null }));
vi.mock("@/features/tracker-integration/reply-tracker-state", () => ({ ReplyTrackerState: () => null }));
vi.mock("@/features/tracker-integration/tracker-issue-action", () => ({ TrackerIssueAction: () => null }));

function sampleComment(): Comment {
    return {
        id: "c1",
        projectId: "p1",
        context: "PCB",
        status: "OPEN",
        content: "Check trace clearance",
        author: "Alice",
        timestamp: "2026-01-01T00:00:00Z",
        location: { x: 10, y: 20, layer: "F.Cu", page: "" },
        replies: [],
    };
}

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe("visualizer comment replies", () => {
    it("returns false from useVisualizerCommentActions.reply on failure and true on success", async () => {
        const setComments = vi.fn();
        const { result } = renderHook(() => useVisualizerCommentActions({
            projectId: "p1",
            commit: null,
            author: "Alice",
            draft: null,
            setComments,
            refresh: vi.fn(),
            lastSelection: { current: null },
            onPosted: vi.fn(),
            onDeleted: vi.fn(),
        }));

        api.fetchApi.mockResolvedValueOnce({ ok: false, status: 500 } as Response);
        api.readApiError.mockResolvedValueOnce("Reply rejected");
        const failed = await result.current.reply("c1", "Unsaved reply");
        expect(failed).toBe(false);
        expect(toastMock.error).toHaveBeenCalledWith("Reply rejected");
        expect(setComments).not.toHaveBeenCalled();

        const updated = {
            ...sampleComment(),
            replies: [{ id: "r1", author: "Alice", content: "Saved reply", timestamp: "2026-01-02T00:00:00Z" }],
        };
        api.fetchApi.mockResolvedValueOnce({
            ok: true,
            json: async () => ({ comment: updated }),
        } as Response);
        const succeeded = await result.current.reply("c1", "Saved reply");
        expect(succeeded).toBe(true);
        expect(setComments).toHaveBeenCalledTimes(1);
    });

    it("keeps CommentCard reply composer open with draft text when reply fails, and closes on success", async () => {
        const onReply = vi.fn()
            .mockResolvedValueOnce(false)
            .mockResolvedValueOnce(true);

        render(
            <CommentCard
                projectId="p1"
                comment={sampleComment()}
                screenPosition={{ x: 100, y: 100 }}
                canModify
                onClose={vi.fn()}
                onResolve={vi.fn()}
                onReply={onReply}
                onDelete={vi.fn(async () => undefined)}
            />,
        );

        fireEvent.click(screen.getByRole("button", { name: "Reply" }));
        const input = screen.getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement;
        fireEvent.change(input, { target: { value: "Keep this draft" } });

        const submitButtons = screen.getAllByRole("button", { name: "Reply" });
        const sendButton = submitButtons.find((btn) => btn.textContent === "Reply")!;
        fireEvent.click(sendButton);

        await waitFor(() => expect(onReply).toHaveBeenCalledWith("c1", "Keep this draft"));
        await waitFor(() => expect((screen.getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement).disabled).toBe(false));
        expect((screen.getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement).value).toBe("Keep this draft");

        fireEvent.click(sendButton);
        await waitFor(() => expect(screen.queryByRole("textbox", { name: "Reply" })).toBeNull());
    });

    it("keeps CommentPanel reply composer open and skips markSeen when reply fails, and closes on success", async () => {
        const onReply = vi.fn()
            .mockResolvedValueOnce(false)
            .mockResolvedValueOnce(true);

        render(
            <MemoryRouter>
                <CommentPanel
                    projectId="p1"
                    comments={[sampleComment()]}
                    onClose={vi.fn()}
                    onResolve={vi.fn()}
                    onReply={onReply}
                    onDelete={vi.fn(async () => undefined)}
                    onCommentClick={vi.fn()}
                    canModify
                    embedded
                />
            </MemoryRouter>,
        );

        fireEvent.click(screen.getByRole("button", { name: "Check trace clearance" }));
        markSeenMock.mockClear();
        fireEvent.click(screen.getByRole("button", { name: "Reply" }));
        const input = screen.getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement;
        fireEvent.change(input, { target: { value: "Panel draft text" } });

        const sendButton = screen.getByRole("button", { name: "Send reply" });
        fireEvent.click(sendButton);

        await waitFor(() => expect(onReply).toHaveBeenCalledWith("c1", "Panel draft text"));
        await waitFor(() => expect((screen.getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement).disabled).toBe(false));
        expect((screen.getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement).value).toBe("Panel draft text");
        expect(markSeenMock).not.toHaveBeenCalled();

        fireEvent.click(sendButton);
        await waitFor(() => expect(screen.queryByRole("textbox", { name: "Reply" })).toBeNull());
        expect(markSeenMock).toHaveBeenCalledTimes(1);
    });

    it("says how often the sheet changed since the open comment, with a link to its history", () => {
        const comments = ["c1", "c2", "c3"].map((id) => ({ ...sampleComment(), id }));
        const panel = (highlightedId: string) => (
            <MemoryRouter initialEntries={["/project/p1?section=visualizers&commit=abc"]}>
                <CommentPanel
                    projectId="p1"
                    comments={comments}
                    highlightedId={highlightedId}
                    changedSince={[
                        { comment_id: "c1", path: "hw/main.kicad_pcb", changes: 3 },
                        { comment_id: "c2", path: "hw/main.kicad_pcb", changes: 1 },
                    ]}
                    onClose={vi.fn()}
                    onResolve={vi.fn()}
                    onReply={vi.fn()}
                    onDelete={vi.fn(async () => undefined)}
                    onCommentClick={vi.fn()}
                    canModify
                    embedded
                />
            </MemoryRouter>
        );
        const view = render(panel("c1"));
        const link = screen.getByRole("link", { name: "3 changes since this comment" });
        const query = new URLSearchParams(link.getAttribute("href")!.split("?")[1]);
        expect(Object.fromEntries(query)).toEqual({ section: "history", show: "files", commit: "abc", file: "hw/main.kicad_pcb" });
        view.rerender(panel("c2"));
        expect(screen.getByRole("link", { name: "1 change since this comment" })).toBeInTheDocument();
        view.rerender(panel("c3"));
        expect(screen.queryByRole("link", { name: /since this comment/ })).toBeNull();
    });
});
