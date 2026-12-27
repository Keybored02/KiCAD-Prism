import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CommentPanel } from "@/components/comment-panel";
import type { Comment } from "@/types/comments";

const markSeen = vi.hoisted(() => vi.fn());
vi.mock("./unread", () => ({ useUnreadThreads: () => ({ isUnread: (thread: Comment) => thread.id === "full", markSeen }) }));
vi.mock("./rich-composer", () => ({
    RichComposer: ({ initialMarkdown, ariaLabel }: { initialMarkdown?: string; ariaLabel: string }) => (
        <textarea aria-label={ariaLabel} defaultValue={initialMarkdown ?? ""} />
    ),
}));

const reply = (id: string) => ({ id, author: `author ${id}`, timestamp: "2026-12-26T11:00:00Z", content: `answer ${id}`, permissions: { canEdit: true } });
const full = {
    id: "full", context: "SCH", status: "OPEN", author: "Marta", timestamp: "2026-12-26T10:00:00Z", content: "**Swap** the sense pins\nand check @luca@team.example",
    contentFormat: "md", elementRef: "U1", elementType: "symbol", commentClass: "task", severity: "major", mentions: ["luca@team.example", "old@team.example"],
    location: { x: 0, y: 0, layer: "" }, replies: ["r1", "r2", "r3", "r4", "r5"].map(reply), anchor: { state: "pinned", commit: "abc1234" },
    tracker: { linkState: "linked", provider: "github", externalNumber: "405", externalUrl: "https://github.com/o/r/issues/405", syncState: "failed", lastError: { message: "No write access" } },
    permissions: { canReply: true, canEdit: true, canDelete: true, canResolve: true, canRetry: true },
} as unknown as Comment;
const plain = { ...full, id: "plain", content: "Why 33k?", contentFormat: "plain", commentClass: "question", severity: "info", elementRef: undefined, elementType: undefined, mentions: [], replies: [], tracker: undefined, permissions: { canPublish: true } } as unknown as Comment;

const actions = {
    onClose: vi.fn(), onResolve: vi.fn(), onReply: vi.fn(async () => true), onDelete: vi.fn(async () => undefined), onCommentClick: vi.fn(),
    onThreadClose: vi.fn(), onPromote: vi.fn(async () => undefined), onRetrySync: vi.fn(async () => undefined), onReattach: vi.fn(async () => undefined),
};
const panel = (props: Partial<Parameters<typeof CommentPanel>[0]> = {}) => (
    <MemoryRouter><CommentPanel projectId="p1" comments={[full, plain]} canModify embedded {...actions} {...props} /></MemoryRouter>
);
const item = (id: string) => within(document.querySelector<HTMLElement>(`[data-thread="${id}"]`)!);
async function menu(id: string) {
    fireEvent.keyDown(item(id).getByRole("button", { name: "Thread actions" }), { key: "Enter" });
    return within(await screen.findByRole("menu"));
}

beforeEach(() => vi.clearAllMocks());

describe("a thread in the panel", () => {
    it("is one short row until it is opened, with what needs attention", () => {
        render(panel({ anchorStatuses: { full: { state: "missing" } as never } }));
        const row = item("full");
        expect(row.getByRole("button", { name: /Swap the sense pins/ })).toHaveAttribute("aria-expanded", "false");
        expect(row.getByText("U1 · Marta · 5 replies")).toBeInTheDocument();
        expect(row.getByTitle("Task, Major")).toHaveTextContent("Major");
        expect(row.getByRole("img", { name: "Task" })).toBeInTheDocument();
        expect(row.getByRole("img", { name: "New activity" })).toBeInTheDocument();
        expect(row.getByText("Object is missing on this revision")).toBeInTheDocument();
        expect(row.getByRole("img", { name: "Sync failed" })).toHaveAttribute("title", "Sync failed: No write access");
        for (const name of ["Reply", "Resolve thread", "Thread actions", "Reattach to selected object"]) {
            expect(row.queryByRole("button", { name })).toBeNull();
        }
        expect(row.queryByText("answer r5")).toBeNull();
    });

    it("closes when the browser answers the scroll with a promise", () => {
        const scroll = vi.fn(() => Promise.resolve());
        Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: scroll });
        try {
            render(panel());
            fireEvent.click(item("full").getByRole("button", { name: /Swap/ }));
            expect(scroll).toHaveBeenCalledTimes(1);
            fireEvent.click(item("plain").getByRole("button", { name: "Why 33k?" }));
            expect(item("full").getByRole("button", { name: /Swap/ })).toHaveAttribute("aria-expanded", "false");
        } finally {
            Reflect.deleteProperty(Element.prototype, "scrollIntoView");
        }
    });

    it("opens one at a time, and closes from its header", () => {
        render(panel());
        fireEvent.click(item("full").getByText("U1 · Marta · 5 replies"));
        expect(actions.onCommentClick).toHaveBeenCalledWith(full);
        expect(item("full").getByRole("button", { name: "Reply" })).toBeInTheDocument();
        fireEvent.click(item("plain").getByRole("button", { name: "Why 33k?" }));
        expect(item("full").queryByRole("button", { name: "Reply" })).toBeNull();
        fireEvent.click(item("plain").getByRole("button", { name: /Marta/ }));
        expect(item("plain").queryByRole("button", { name: "Reply" })).toBeNull();
        expect(actions.onThreadClose).toHaveBeenCalledTimes(1);
    });

    it("shows the last replies, and only the people the text does not name", () => {
        render(panel({ highlightedId: "full" }));
        const open = item("full");
        // Opened from the design, not from its row.
        expect(markSeen).toHaveBeenCalledWith(full);
        expect(open.queryByRole("img", { name: "New activity" })).toBeNull();
        expect(open.queryByText("answer r2")).toBeNull();
        expect(open.getByText("answer r3")).toBeInTheDocument();
        fireEvent.click(open.getByRole("button", { name: "Show 2 earlier replies" }));
        expect(open.getByText("answer r1")).toBeInTheDocument();
        expect(open.getByText("@old@team.example")).toBeInTheDocument();
        expect(open.queryByText("@luca@team.example")).toBeNull();
    });

    it("resolves with the circle alone", () => {
        const { rerender } = render(panel({ highlightedId: "full" }));
        const circle = item("full").getByRole("button", { name: "Resolve thread" });
        expect(circle).toHaveTextContent("");
        fireEvent.click(circle);
        expect(actions.onResolve).toHaveBeenCalledWith("full", true);
        rerender(panel({ highlightedId: "full", comments: [{ ...full, status: "RESOLVED" }, plain] }));
        fireEvent.click(item("full").getByRole("button", { name: "Reopen thread" }));
        expect(actions.onResolve).toHaveBeenLastCalledWith("full", false);
    });

    it("keeps the rare actions in a menu, each only for who may use it", async () => {
        const { rerender } = render(panel({ highlightedId: "full" }));
        let entries = await menu("full");
        expect(entries.getAllByRole("menuitem").map((entry) => entry.textContent)).toEqual([
            "Quote in reply", "Edit message", "Retry issue sync", "Creation revision", "Delete comment",
        ]);
        expect(entries.getByRole("menuitem", { name: "Creation revision" })).toHaveAttribute("href", expect.stringContaining("commit=abc1234"));
        fireEvent.click(entries.getByRole("menuitem", { name: "Retry issue sync" }));
        expect(actions.onRetrySync).toHaveBeenCalledWith("full");
        // A click in the menu is not a click on the thread under it.
        expect(actions.onCommentClick).not.toHaveBeenCalled();

        rerender(panel({ highlightedId: "plain" }));
        entries = await menu("plain");
        fireEvent.click(entries.getByRole("menuitem", { name: "Create tracker issue" }));
        expect(actions.onPromote).toHaveBeenCalledWith("plain");

        rerender(panel({ highlightedId: "plain", canModify: false, comments: [{ ...plain, permissions: {} }] }));
        entries = await menu("plain");
        expect(entries.getAllByRole("menuitem").map((entry) => entry.textContent)).toEqual(["Creation revision"]);
        expect(item("plain").queryByRole("button", { name: /^(Reply|Resolve thread)$/ })).toBeNull();
    });

    it("shows the reactions to a reader who cannot add one", () => {
        const reactions = [{ reaction: "eyes", count: 1, users: ["Ada"], mine: false }];
        render(panel({ highlightedId: "plain", canModify: false, comments: [{ ...plain, permissions: {}, reactions }] }));
        expect(item("plain").getByRole("button", { name: /^Looking: Ada/ })).toBeDisabled();
        expect(item("plain").queryByRole("button", { name: "Add reaction" })).toBeNull();
    });

    it("quotes and edits from the menu", async () => {
        render(panel({ highlightedId: "full" }));
        fireEvent.click((await menu("full")).getByRole("menuitem", { name: "Quote in reply" }));
        expect((await screen.findByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement).value).toContain("> **Marta** wrote:");
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
        fireEvent.click((await menu("full")).getByRole("menuitem", { name: "Edit message" }));
        expect(await screen.findByRole("textbox", { name: "Edit message" })).toBeInTheDocument();
    });

    it("shows a thread picked on the design that the filter hides", () => {
        const { rerender } = render(panel());
        fireEvent.click(screen.getByRole("button", { name: "Resolved" }));
        expect(document.querySelector("[data-thread]")).toBeNull();
        rerender(panel({ highlightedId: "plain" }));
        expect(item("plain").getByRole("button", { name: "Reply" })).toBeInTheDocument();
    });
});
