import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { HistoryViewer } from "./history-viewer";

const api = vi.hoisted(() => ({ fetchJson: vi.fn(), fetchApi: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/api")>()),
    fetchJson: api.fetchJson,
    fetchApi: api.fetchApi,
}));

const sha = (letter: string) => letter.repeat(40);
const commit = (letter: string, more = {}) => ({
    hash: letter.repeat(7), full_hash: sha(letter), author: "Ann", email: "", date: "2026-03-01T10:00:00Z",
    message: `commit ${letter}`, project_present: true, ...more,
});
let path = "";
let contents: Record<string, string> = {};

beforeEach(() => {
    api.fetchJson.mockImplementation(async (url: string) => url.includes("/file-history?") ? {
        path, links: [], in_other_project: false, has_more: false, resolved_ref_sha: "tip",
        commits: [
            commit("a", { path }), commit("b", { path, removed: true }),
            // The project was in another folder, and could not be opened.
            commit("c", { path: `old/${path}`, project_present: false, project_folder: "old" }),
        ],
    } : { releases: [], commits: [], has_more: false });
    api.fetchApi.mockImplementation(async (url: string) => {
        const text = contents[new URL(url, "http://x").searchParams.get("commit") ?? ""];
        return text === undefined
            ? new Response(JSON.stringify({ detail: "The file is not in this commit" }), { status: 404 })
            : new Response(text);
    });
    URL.createObjectURL = vi.fn(() => "blob:version");
    URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

let search = "";
function Where() {
    search = useLocation().search;
    return null;
}

function show(file: string, more = "") {
    path = file;
    render(
        <MemoryRouter initialEntries={[`/?section=history&file=${file}${more}`]}>
            <TooltipProvider>
                <Where />
                <HistoryViewer projectId="p1" onViewCommit={vi.fn()} onOpenVisualizer={vi.fn()} canCompareDiffs canComment={false} />
            </TooltipProvider>
        </MemoryRouter>,
    );
}
const row = async (message: string) =>
    within((await screen.findByRole("button", { name: message })).closest<HTMLElement>("[data-row]")!);
const lines = () => screen.getAllByRole("row").map((line) => line.textContent);

it("compares two versions of a text, also from before the project could be opened", async () => {
    contents = { [sha("c")]: "Notes\nR1 is 10k\n", [sha("a")]: "Notes\r\nR1 is 22k\r\nR2 is DNP\r\n" };
    show("notes.md");
    expect((await row("commit b")).queryByRole("button", { name: "Base" })).toBeNull();
    fireEvent.click((await row("commit c")).getByRole("button", { name: "Base" }));
    fireEvent.click((await row("commit a")).getByRole("button", { name: "Compare" }));
    fireEvent.click(screen.getByRole("button", { name: "Open comparison" }));

    await screen.findByRole("region", { name: "Changed lines" });
    expect(new URLSearchParams(search).get("versions")).toBe(`${sha("c")}..${sha("a")}`);
    expect(screen.getByText("2 added")).toBeTruthy();
    expect(screen.getByText("1 removed")).toBeTruthy();
    expect(lines()).toEqual(["11Notes", "2−RemovedR1 is 10k", "2+AddedR1 is 22k", "3+AddedR2 is DNP"]);
    expect(screen.getByText("22k").className).toContain("bg-success/30");

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(new URLSearchParams(search).has("versions")).toBe(false);
    expect(screen.getByRole("button", { name: "Open comparison" })).toBeTruthy();
});

it("folds the lines that did not change, and opens them", async () => {
    const text = Array.from({ length: 700 }, (_, index) => `line ${index + 1}`);
    contents = { [sha("c")]: text.join("\n"), [sha("a")]: text.with(0, "first").join("\n") };
    show("notes.txt", `&versions=${sha("c")}..${sha("a")}`);
    await screen.findByRole("region", { name: "Changed lines" });
    // Two versions of the first line, three lines after it, and the button.
    expect(lines()).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "696 unchanged lines" }));
    expect(lines()).toHaveLength(506);
    fireEvent.click(screen.getByRole("button", { name: "196 unchanged lines" }));
    expect(lines()).toHaveLength(701);
});

it("says when the text is the same, or a version is missing", async () => {
    contents = { [sha("c")]: "a\r\n", [sha("a")]: "a\n" };
    show("notes.txt", `&versions=${sha("c")}..${sha("a")}`);
    expect(await screen.findByText("The text is the same in both versions.")).toBeTruthy();
    cleanup();
    show("notes.txt", `&versions=${sha("d")}..${sha("a")}`);
    expect((await screen.findByRole("alert")).textContent).toBe("ddddddd: The file is not in this commit");
});

it("shows two versions of a PDF or an image side by side", async () => {
    contents = { [sha("c")]: "%PDF-1", [sha("a")]: "%PDF-2" };
    show("plan.pdf", `&versions=${sha("c")}..${sha("a")}`);
    await waitFor(() => expect(screen.getByTitle("Base: commit c").tagName).toBe("IFRAME"));
    expect(screen.getByTitle("Compare: commit a").getAttribute("src")).toBe("blob:version#view=FitH");
    // Never as a page, whatever the server says it is.
    expect(vi.mocked(URL.createObjectURL).mock.calls.map(([file]) => (file as Blob).type)).toEqual(["application/pdf", "application/pdf"]);
    cleanup();
    show("photo.png", `&versions=${sha("c")}..${sha("a")}`);
    expect(await screen.findByRole("img", { name: "Compare: commit a" })).toBeTruthy();
});
