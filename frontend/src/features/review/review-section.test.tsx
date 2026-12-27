import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fetchJson } from "@/lib/api";
import type { Comment } from "@/types/comments";

import { ReviewRunProvider } from "./review-run";
import { ReviewSection } from "./review-section";
import { ReviewStepper } from "./review-stepper";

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
const reads = () => vi.mocked(fetchJson).mock.calls
    .map(([url]) => new URL(String(url), "http://prism.test"))
    .filter((url) => url.pathname.endsWith("/review-threads"))
    .map((url) => url.searchParams);

function Page() {
    const params = new URLSearchParams(useLocation().search);
    const listOpen = params.get("section") === "review";
    const navigate = useNavigate();
    return (
        <ReviewRunProvider projectId="p1" listOpen={listOpen}>
            <output data-testid="url">{params.toString()}</output>
            <button type="button" onClick={() => navigate(-1)}>Browser back</button>
            {listOpen ? <ReviewSection projectId="p1" /> : <ReviewStepper />}
        </ReviewRunProvider>
    );
}

const mount = (search = "section=review") => render(
    <MemoryRouter initialEntries={[`/project/p1?${search}`]}><Page /></MemoryRouter>,
);
const url = () => new URLSearchParams(screen.getByTestId("url").textContent ?? "");
const row = (name: RegExp) => within(screen.getByRole("list", { name: "Threads" })).getByRole("button", { name });
const press = async (name: string | RegExp) => {
    await act(async () => {
        fireEvent.click(screen.getByRole("button", { name }));
    });
};

beforeEach(() => {
    vi.mocked(fetchJson).mockReset();
    answer = () => ({ threads: [ONE, TWO, THREE], total: 3, authors: [{ key: "u1", name: "Ada", count: 3 }] });
    vi.mocked(fetchJson).mockImplementation(async (input) => {
        const target = new URL(String(input), "http://prism.test");
        if (target.pathname.endsWith("/releases")) return { releases: [{ tag: "v1.0", full_hash: "a".repeat(40) }] };
        return answer(target.searchParams);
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
        expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();

        await press("Next");
        expect(Object.fromEntries(url())).toMatchObject({ section: "history", base: "a".repeat(40), diff: "sch", comment: "two" });
        await press("Next");
        expect(Object.fromEntries(url())).toMatchObject({ section: "visualizers", tab: "sch", comment: "three" });
        expect(url().has("base")).toBe(false);
        expect(screen.getByText("3 of 3")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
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
        await press("Next");
        await waitFor(() => expect(url().get("comment")).toBe("three"));
        expect(reads().at(-1)?.get("cursor")).toBe("after-two");
        expect(screen.getByText("3 of 3")).toBeInTheDocument();
    });

    it("finds its place again when the page is reloaded on an open thread", async () => {
        mount("section=visualizers&tab=sch&comment=three&review=status%3Dopen");
        expect(await screen.findByText("3 of 3")).toBeInTheDocument();
        await press("Review");
        expect(url().get("section")).toBe("review");
        expect(url().has("comment")).toBe(false);
    });

    it("shows no steps for a comment that a plain link opened", () => {
        mount("section=visualizers&comment=one");
        expect(screen.queryByRole("group", { name: "Review" })).toBeNull();
        expect(reads()).toHaveLength(0);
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
