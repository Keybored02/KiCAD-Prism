import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fetchJson } from "@/lib/api";
import { forgetServerState } from "@/lib/server-state";
import type { Comment } from "@/types/comments";

import { ReviewRunProvider } from "./review-run";
import { ReviewSection } from "./review-section";
import { ReviewStepper } from "./review-stepper";

vi.mock("@/features/tracker-integration/tracker-settings-dialog", () => ({
    TrackerSettingsDialog: ({ isAdmin, onOpenChange }: { isAdmin: boolean; onOpenChange: (open: boolean) => void }) => (
        <div role="dialog" aria-label={isAdmin ? "Settings to change" : "Settings to read"}>
            <button type="button" onClick={() => onOpenChange(false)}>Close settings</button>
        </div>
    ),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/lib/api")>(),
    fetchJson: vi.fn(),
}));

const thread = (id: string, part: Partial<Comment> = {}): Comment => ({
    id, author: "Ada", timestamp: "2026-12-26T10:00:00Z", status: "OPEN", context: "PCB", scope: "canvas",
    location: { x: 0, y: 0, layer: "F.Cu" }, content: `Thread ${id}`, contentFormat: "md", replies: [],
    commentClass: "task", severity: "major", mentions: [], ...part,
});
const ONE = thread("one");
const TWO = thread("two", { scope: "comparison", baseCommit: "a".repeat(40), compareCommit: "b".repeat(40), comparisonDomain: "SCH" });
const THREE = thread("three", { context: "SCH", elementRef: "R12" });

let answer: (query: URLSearchParams) => unknown;
let repository: unknown;
const reads = () => vi.mocked(fetchJson).mock.calls
    .map(([url]) => new URL(String(url), "http://prism.test"))
    .filter((url) => url.pathname.endsWith("/review-threads"))
    .map((url) => url.searchParams);

function Page({ isAdmin }: { isAdmin: boolean }) {
    const params = new URLSearchParams(useLocation().search);
    const listOpen = params.get("section") === "review";
    const navigate = useNavigate();
    return (
        <ReviewRunProvider projectId="p1" listOpen={listOpen}>
            <output data-testid="url">{params.toString()}</output>
            <button type="button" onClick={() => navigate(-1)}>Browser back</button>
            {listOpen ? <ReviewSection projectId="p1" isAdmin={isAdmin} /> : <ReviewStepper />}
        </ReviewRunProvider>
    );
}

const mount = (search = "section=review", isAdmin = false) => render(
    <MemoryRouter initialEntries={[`/project/p1?${search}`]}><Page isAdmin={isAdmin} /></MemoryRouter>,
);
const url = () => new URLSearchParams(screen.getByTestId("url").textContent ?? "");
const row = (name: RegExp) => within(screen.getByRole("list", { name: "Threads" })).getByRole("button", { name }).closest("li")!;
const press = async (name: string | RegExp) => {
    await act(async () => {
        fireEvent.click(screen.getByRole("button", { name }));
    });
};

beforeEach(() => {
    vi.mocked(fetchJson).mockReset();
    forgetServerState(["project", "p1"]);
    repository = { mode: "off", provider: null, issues: [], readAt: null, truncated: false, error: null };
    answer = () => ({ threads: [ONE, TWO, THREE], total: 3, authors: [{ key: "u1", name: "Ada", count: 3 }] });
    vi.mocked(fetchJson).mockImplementation(async (input) => {
        const target = new URL(String(input), "http://prism.test");
        if (target.pathname.endsWith("/releases")) return { releases: [{ tag: "v1.0", full_hash: "a".repeat(40) }] };
        if (target.pathname.endsWith("/tracker/issues")) return repository;
        return answer(target.searchParams);
    });
});

const issue = (number: number, createdAt: string, part = {}) => ({
    number, createdAt, title: `Issue ${number}`, url: `https://github.com/acme/board/issues/${number}`,
    labels: [], assignees: [], author: "ana", ...part,
});
const shownIn = (list: HTMLElement) => within(list).getAllByRole("listitem").map((item) => item.textContent ?? "");

describe("Repository issues in Review", () => {
    beforeEach(() => {
        repository = {
            mode: "all", provider: "github", readAt: "2026-12-26T12:00:00Z", truncated: false, error: null,
            issues: [
                issue(8, "2026-12-27T10:00:00Z", { labels: ["bug", "firmware"], assignees: ["luca"] }),
                issue(7, "2026-12-20T10:00:00Z"),
            ],
        };
    });

    it("lists them among the threads by date, and each opens on its host", async () => {
        mount();
        const link = await screen.findByRole("link", { name: "Issue 8" });
        expect(link).toHaveAttribute("href", "https://github.com/acme/board/issues/8");
        expect(link).toHaveAttribute("target", "_blank");
        const rows = shownIn(await screen.findByRole("list", { name: "Threads" }));
        expect(rows.map((text) => /Issue \d|Thread (?:one|two|three)/.exec(text)?.[0])).toEqual(["Issue 8", "Thread one", "Thread two", "Thread three", "Issue 7"]);
        expect(rows[0]).toContain("ana · Assigned to luca");
        expect(rows[0]).toContain("GitHub #8");
        expect(screen.getByText("1–5 of 5")).toBeInTheDocument();
    });

    it("holds back the issues older than the last thread loaded", async () => {
        answer = () => ({ threads: [ONE], total: 90, authors: [], nextCursor: "next" });
        mount();
        expect(await screen.findByRole("link", { name: "Issue 8" })).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "Issue 7" })).toBeNull();
        expect(screen.getByText("1–2 of 92")).toBeInTheDocument();
    });

    it("tells threads from issues with a filter that the server is not asked for", async () => {
        mount("section=review&review=status%3Dopen%26source%3Dhost");
        expect(shownIn(await screen.findByRole("list", { name: "Threads" }))).toHaveLength(2);
        expect(screen.getByRole("combobox", { name: "Source" })).toHaveTextContent("From GitHub");
        expect(reads()[0].has("source")).toBe(false);
    });

    it("leaves them out of filters they have no answer for", async () => {
        mount("section=review&review=status%3Dopen%26severity%3Dmajor");
        await screen.findByRole("combobox", { name: "Source" });
        expect(screen.queryByRole("link", { name: /Issue/ })).toBeNull();
        await press("Resolved");
        await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0]));
        expect(screen.queryByRole("link", { name: /Issue/ })).toBeNull();
        await press("All");
        expect(await screen.findByRole("link", { name: "Issue 8" })).toBeInTheDocument();
    });

    it("says when the list is being read, or could not be", async () => {
        repository = { ...repository as object, issues: [], readAt: null };
        answer = () => ({ threads: [], total: 0, authors: [] });
        const { unmount } = mount();
        expect(await screen.findByText("Reading the issues from GitHub…")).toBeInTheDocument();
        unmount();
        forgetServerState(["project", "p1"]);
        repository = { ...repository as object, error: "installation revoked" };
        mount();
        expect(await screen.findByText("Issues from GitHub not up to date")).toHaveAttribute("title", "installation revoked");
    });

    it("has no filter for them while the project does not show them", async () => {
        repository = { mode: "off", provider: null, issues: [], readAt: null, truncated: false, error: null };
        mount();
        await screen.findByRole("list", { name: "Threads" });
        expect(screen.queryByRole("combobox", { name: "Source" })).toBeNull();
    });
});

describe("Review", () => {
    it("lists every open thread with where it is, and names tagged revisions", async () => {
        mount();
        await screen.findByRole("list", { name: "Threads" });
        expect(reads()[0].toString()).toBe("status=open&limit=50");
        await waitFor(() => expect(row(/Thread two/)).toHaveTextContent("v1.0 → bbbbbbb"));
        expect(row(/Thread three/)).toHaveTextContent("Schematic · R12");
        expect(screen.getByText("1–3 of 3")).toBeInTheDocument();
    });

    it("asks for the filters, keeps them in the address and clears them", async () => {
        mount("section=review&review=status%3Dopen%26severity%3Dmajor");
        await screen.findByRole("list", { name: "Threads" });
        answer = () => ({ threads: [], total: 0, authors: [] });
        await press("Resolved");
        expect(reads().at(-1)?.toString()).toBe("status=resolved&severity=major&limit=50");
        expect(url().get("review")).toBe("status=resolved&severity=major");
        expect(await screen.findByText("No matches")).toBeInTheDocument();
        await act(async () => {
            fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0]);
        });
        expect(url().get("review")).toBe("status=resolved");
        expect(await screen.findByText("No resolved threads")).toBeInTheDocument();
    });

    it("walks the list from one thread to the next without reading it again, and Back returns to it", async () => {
        mount();
        await screen.findByRole("list", { name: "Threads" });
        const before = reads().length;
        fireEvent.click(row(/Thread one/));
        expect(Object.fromEntries(url())).toMatchObject({ section: "visualizers", tab: "pcb", comment: "one" });
        expect(screen.getByText("1 of 3")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Previous comment" })).toBeDisabled();

        await press("Next comment");
        expect(Object.fromEntries(url())).toMatchObject({ section: "history", base: "a".repeat(40), diff: "sch", comment: "two" });
        await press("Next comment");
        expect(Object.fromEntries(url())).toMatchObject({ section: "visualizers", tab: "sch", comment: "three" });
        expect(url().has("base")).toBe(false);
        expect(screen.getByText("3 of 3")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Next comment" })).toBeDisabled();
        expect(reads()).toHaveLength(before);

        await press("Browser back");
        await screen.findByRole("list", { name: "Threads" });
        await waitFor(() => expect(reads().length).toBeGreaterThan(before));
    });

    it("reads the next page when Next passes the last thread loaded", async () => {
        answer = (query) => (query.has("cursor")
            ? { threads: [THREE], total: 3, authors: [] }
            : { threads: [ONE, TWO], total: 3, authors: [], nextCursor: "after-two" });
        mount();
        await screen.findByRole("list", { name: "Threads" });
        expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument();
        fireEvent.click(row(/Thread two/));
        await press("Next comment");
        await waitFor(() => expect(url().get("comment")).toBe("three"));
        expect(reads().at(-1)?.get("cursor")).toBe("after-two");
        expect(screen.getByText("3 of 3")).toBeInTheDocument();
    });

    it("finds its place again when the page is reloaded on an open thread", async () => {
        mount("section=visualizers&tab=sch&comment=three&review=status%3Dopen");
        expect(await screen.findByText("3 of 3")).toBeInTheDocument();
        await press("Previous comment");
        expect(url().get("comment")).toBe("two");
    });

    it("shows no steps for a comment that a plain link opened", () => {
        mount("section=visualizers&comment=one");
        expect(screen.queryByRole("group", { name: "Review" })).toBeNull();
        expect(reads()).toHaveLength(0);
    });

    it("shows no issues for a project that publishes none", async () => {
        mount();
        await screen.findByRole("list", { name: "Threads" });
        expect(screen.queryByText("Issue")).toBeNull();
        expect(screen.queryByRole("combobox", { name: "Issue" })).toBeNull();
    });

    it("shows each thread's issue, as a link that does not open the thread, and when they are out of step", async () => {
        const issue = (externalNumber: string, part = {}) => ({
            tracker: {
                linkState: "linked", provider: "github", syncState: "confirmed", externalNumber,
                externalUrl: `https://github.test/issues/${externalNumber}`, ...part,
            },
        });
        answer = () => ({
            threads: [
                thread("one", issue("12")),
                thread("two", issue("13", { syncState: "failed", lastError: { message: "Not allowed" } })),
                thread("three", issue("14", { linkState: "deleted" })),
                thread("four", { tracker: { linkState: null, provider: "github" } }),
                thread("five", { tracker: { linkState: "linked", provider: "gitlab", syncState: "pending" } }),
            ],
            total: 5, authors: [], issues: true,
        });
        mount();
        const link = await screen.findByRole("link", { name: "GitHub #12" });
        expect(link).toHaveAttribute("href", "https://github.test/issues/12");
        expect(row(/Thread one/)).not.toHaveTextContent(/Sync/);
        expect(within(row(/Thread two/)).getByRole("img", { name: "Sync failed" })).toHaveAttribute("title", "Sync failed: Not allowed");
        expect(row(/Thread three/)).toHaveTextContent("GitHub #14Issue deleted");
        expect(row(/Thread four/)).not.toHaveTextContent("GitHub");
        expect(row(/Thread five/)).toHaveTextContent("GitLabSyncing");

        fireEvent.click(link);
        expect(url().get("section")).toBe("review");
        await press("Thread one");
        expect(url().get("comment")).toBe("one");
    });

    it("filters by issue, and keeps the column while the answer loads", async () => {
        answer = () => ({ threads: [ONE], total: 1, authors: [], issues: true });
        mount("section=review&review=status%3Dopen%26issue%3Dfailed");
        await screen.findByRole("list", { name: "Threads" });
        expect(reads()[0].toString()).toBe("status=open&issue=failed&limit=50");
        expect(screen.getByRole("combobox", { name: "Issue" })).toHaveTextContent("Not synced");
        answer = () => new Promise(() => undefined);
        await act(async () => {
            fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0]);
        });
        expect(url().get("review")).toBe("status=open");
        expect(screen.getByRole("combobox", { name: "Issue" })).toHaveTextContent("With or without issue");
    });

    it.each([[false, "Settings to read"], [true, "Settings to change"]])("opens the issue settings and reads the list again after them (admin: %s)", async (isAdmin, name) => {
        mount("section=review", isAdmin);
        await screen.findByRole("list", { name: "Threads" });
        const before = reads().length;
        await press("Issue settings");
        expect(await screen.findByRole("dialog", { name })).toBeInTheDocument();
        await press("Close settings");
        expect(screen.queryByRole("dialog")).toBeNull();
        await waitFor(() => expect(reads().length).toBeGreaterThan(before));
    });

    it("downloads the list under its filters", async () => {
        mount("section=review&review=status%3Dall%26severity%3Dmajor");
        await screen.findByRole("list", { name: "Threads" });
        expect(screen.getByRole("link", { name: "Download these threads" }))
            .toHaveAttribute("href", "/api/projects/p1/review-threads/report?status=all&severity=major");
        answer = () => ({ threads: [], total: 0, authors: [] });
        await press("Refresh the review");
        expect(await screen.findByRole("button", { name: "Download these threads" })).toBeDisabled();
    });

    it("says when the list cannot be read, and reads it again", async () => {
        const good = answer;
        answer = () => { throw new Error("Database is down"); };
        mount();
        expect(await screen.findByText("Database is down")).toBeInTheDocument();
        answer = good;
        await press("Retry");
        await screen.findByRole("list", { name: "Threads" });
        expect(screen.queryByText("Database is down")).toBeNull();
    });
});
