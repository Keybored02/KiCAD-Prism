import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { CommentPanel } from "./comment-panel";
import type { Comment } from "@/types/comments";

vi.mock("@/features/rich-comments/unread", () => ({
    useUnreadThreads: () => ({ isUnread: () => false, markSeen: () => undefined }),
}));
vi.mock("@/features/rich-comments/thread-message", () => ({ ThreadMessage: () => null }));
// A textarea standing in for the editor: it opens on `initialMarkdown` and reports each change.
vi.mock("@/features/rich-comments/rich-composer", () => ({
    RichComposer: ({ initialMarkdown, onChange, ariaLabel }: {
        initialMarkdown?: string;
        onChange: (state: { markdown: string; uploading: boolean }) => void;
        ariaLabel: string;
    }) => (
        <textarea
            aria-label={ariaLabel}
            defaultValue={initialMarkdown ?? ""}
            onChange={(event) => onChange({ markdown: event.target.value, uploading: false })}
        />
    ),
}));
vi.mock("@/features/rich-comments/snip-gallery", () => ({ SnipGallery: () => null }));
vi.mock("@/features/tracker-integration/reply-tracker-state", () => ({ ReplyTrackerState: () => null }));
vi.mock("@/features/tracker-integration/tracker-issue-action", () => ({ TrackerIssueAction: () => null }));

// jsdom applies no stylesheet of ours: give the panel's scroller the overflow the app's CSS gives it.
beforeAll(() => {
    const style = document.createElement("style");
    style.textContent = ".overflow-auto { overflow-y: auto; }";
    document.head.appendChild(style);
});

function comments(count: number): Comment[] {
    return Array.from({ length: count }, (_, index) => ({
        id: `c${index}`,
        context: index % 2 ? "PCB" : "SCH",
        status: "OPEN",
        content: `thread ${index}`,
        author: "a",
        createdAt: "2026-01-01T00:00:00Z",
        replies: [],
    })) as unknown as Comment[];
}

function renderPanel(count: number, canModify = false) {
    return render(
        <MemoryRouter>
            <CommentPanel
                projectId="p1"
                comments={comments(count)}
                onClose={() => undefined}
                onResolve={() => undefined}
                onReply={async () => true}
                onDelete={async () => undefined}
                onCommentClick={() => undefined}
                canModify={canModify}
                embedded
            />
        </MemoryRouter>,
    );
}

describe("CommentPanel windowing", () => {
    it("renders every thread of a short list", () => {
        const { container } = renderPanel(40);
        expect(container.querySelectorAll("[data-row]")).toHaveLength(40 + 2);
        expect(screen.getByText("Schematic")).toBeTruthy();
        expect(screen.getByText("PCB Layout")).toBeTruthy();
    });

    it("mounts only the threads near the viewport of a long list", () => {
        const { container } = renderPanel(1000);
        const rows = container.querySelectorAll("[data-row]").length;
        expect(rows).toBeGreaterThan(0);
        expect(rows).toBeLessThan(120);
    });
});

describe("CommentPanel reply drafts", () => {
    it("keeps an open reply and its draft while another thread is open", () => {
        renderPanel(4, true);
        const box = () => screen.queryByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement | null;
        fireEvent.click(screen.getByRole("button", { name: "thread 0" }));
        fireEvent.click(screen.getByRole("button", { name: "Reply" }));
        fireEvent.change(box()!, { target: { value: "half-written answer" } });

        fireEvent.click(screen.getByRole("button", { name: "thread 2" }));
        expect(box()).toBeNull();

        fireEvent.click(screen.getByRole("button", { name: "thread 0" }));
        expect(box()!.value).toBe("half-written answer");
    });
});
