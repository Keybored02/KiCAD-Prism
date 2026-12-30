import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { CommentPanel } from "@/components/comment-panel";
import type { Comment } from "@/types/comments";

import { linkedThreads } from "./linked-threads";

vi.mock("@/features/rich-comments/unread", () => ({
    useUnreadThreads: () => ({ isUnread: () => false, markSeen: () => undefined }),
}));
vi.mock("@/features/rich-comments/thread-message", () => ({ ThreadMessage: () => null }));

const thread = (id: string, context: "SCH" | "PCB", elementType: string | undefined, elementRef: string | undefined, part: Partial<Comment> = {}) => ({
    id, context, elementType, elementRef, status: "OPEN", author: id, timestamp: "2026-12-26T10:00:00Z",
    content: id, replies: [], mentions: [], commentClass: "task", severity: "minor", location: { x: 0, y: 0, layer: "" }, ...part,
}) as Comment;
const links = (comments: Comment[]) => Object.fromEntries(
    [...linkedThreads(comments)].map(([id, others]) => [id, others.map((other) => other.id)]),
);

describe("linkedThreads", () => {
    it("links open threads on one component across the two views, through its pins and pads too", () => {
        expect(links([
            thread("symbol", "SCH", "symbol", "U1"),
            thread("pin", "SCH", "pin", "U1"),
            thread("pad", "PCB", "pad", "U1"),
            thread("other", "PCB", "footprint", "U10"),
        ])).toEqual({ symbol: ["pad"], pin: ["pad"], pad: ["symbol", "pin"] });
    });

    it("counts only open threads, and shows them on a resolved one", () => {
        expect(links([
            thread("done", "SCH", "symbol", "R1", { status: "RESOLVED" }),
            thread("open", "PCB", "footprint", "R1"),
        ])).toEqual({ done: ["open"] });
    });

    it("links nothing without an exact component", () => {
        expect(links([
            thread("net", "SCH", "net", "GND"), thread("track", "PCB", "net", "GND"),
            thread("point", "SCH", undefined, undefined), thread("area", "PCB", undefined, undefined),
            thread("new", "SCH", "symbol", "R?"), thread("placed", "PCB", "footprint", "R?"),
        ])).toEqual({});
    });
});

describe("the comment panel", () => {
    it("shows how many are in the other view, and opens the first even when the filter hides it", () => {
        const onCommentClick = vi.fn();
        render(
            <MemoryRouter>
                <CommentPanel
                    projectId="p1"
                    comments={[
                        thread("done", "PCB", "footprint", "U1", { status: "RESOLVED" }),
                        thread("first", "SCH", "symbol", "U1"),
                        thread("second", "SCH", "pin", "U1"),
                        thread("alone", "SCH", "symbol", "C4"),
                    ]}
                    onClose={() => undefined}
                    onResolve={() => undefined}
                    onReply={async () => true}
                    onDelete={async () => undefined}
                    onCommentClick={onCommentClick}
                    canModify={false}
                    embedded
                />
            </MemoryRouter>,
        );
        const card = (id: string) => within(document.querySelector<HTMLElement>(`[data-thread="${id}"]`)!);
        expect(card("alone").queryByRole("button", { name: /^\+\d+ on / })).toBeNull();
        // Its only thread on the board is resolved.
        expect(card("first").queryByRole("button", { name: /^\+\d+ on / })).toBeNull();

        fireEvent.click(screen.getByRole("button", { name: "Resolved" }));
        expect(document.querySelector('[data-thread="first"]')).toBeNull();
        fireEvent.click(card("done").getByRole("button", { name: "done" }));
        onCommentClick.mockClear();
        const badge = card("done").getByRole("button", { name: "+2 on SCH" });
        expect(badge).toHaveAttribute("title", "2 open comments on U1 on the schematic");
        fireEvent.click(badge);
        expect(onCommentClick).toHaveBeenCalledTimes(1);
        expect(onCommentClick.mock.calls[0][0].id).toBe("first");
        expect(document.querySelector('[data-thread="first"]')).not.toBeNull();
    });
});
