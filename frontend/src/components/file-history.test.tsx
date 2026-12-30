import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { DocumentationBrowser } from "./documentation-browser";
import { HistoryViewer } from "./history-viewer";

const api = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock("./file-dialog", () => ({
    FileDialog: ({ path, fileUrl }: { path: string; fileUrl: (path: string) => string }) => (
        <p role="dialog">{`${path} ${fileUrl(path)} ${fileUrl("/docs/a.png")}`}</p>
    ),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/api")>()),
    fetchJson: api.fetchJson,
}));

const sha = (letter: string) => letter.repeat(40);

function commit(letter: string, extra = {}) {
    return {
        hash: letter.repeat(7), full_hash: sha(letter), author: "Ada", email: "a@example.com",
        date: "2026-03-01T10:00:00Z", message: `commit ${letter}`, removed: false, project_present: true,
        earlier_project_file: null, ...extra,
    };
}

let page: Record<string, unknown>;
let summary: Record<string, unknown>;

beforeEach(() => {
    summary = { path: "docs/new.pdf", filename: "new.pdf", status: "modified", additions: 1, deletions: 0 };
    page = {
        path: "docs/new.pdf", resolved_ref_sha: "tip", has_more: false, in_other_project: false,
        commits: [
            commit("a", { path: "docs/new.pdf" }),
            commit("b", { path: "docs/old.pdf", project_present: false }),
            commit("c", { path: "docs/first.pdf" }),
        ],
        links: [
            { commit: sha("a"), old: "docs/old.pdf", new: "docs/new.pdf", reason: "renamed" },
            { commit: sha("b"), old: "docs/first.pdf", new: "docs/old.pdf", reason: "probable" },
        ],
    };
    api.fetchJson.mockImplementation(async (url: string) => {
        if (url.includes("/file-history?")) return page;
        if (url.includes("/project-files")) {
            return { resolved_commit: "tip", folder: "", project_folder: "", files: [{ path: "docs/new.pdf", size: 42 }] };
        }
        if (url.includes("/releases")) return { releases: [], has_more: false };
        if (url.includes("/summary")) return { files: [{ ...summary }] };
        if (url.includes("/docs")) {
            const change = { path: "hw/docs/plan.pdf", full_hash: sha("a"), author: "Ada", date: "2026-03-01T10:00:00Z" };
            const file = { size: 42, type: "pdf", modified_date: "", is_dir: false };
            return [
                { ...file, name: "plan.pdf", path: "plan.pdf", last_change: change },
                { ...file, name: "local.pdf", path: "local.pdf", last_change: null },
            ];
        }
        return { commits: [commit("d")], has_more: false, resolved_ref_sha: "tip" };
    });
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

function Address() {
    return <output>{useLocation().search}</output>;
}

function show(node: React.ReactNode, search: string) {
    render(
        <MemoryRouter initialEntries={[`/project/p1${search}`]}>
            <TooltipProvider>{node}</TooltipProvider>
            <Address />
        </MemoryRouter>,
    );
}

const openVisualizer = vi.fn();
const viewer = (
    <HistoryViewer
        projectId="p1" branchRef="main" onViewCommit={vi.fn()} onOpenVisualizer={openVisualizer} canCompareDiffs
        canComment={false}
    />
);
const urls = () => api.fetchJson.mock.calls.map(([url]) => url as string);
const row = async (message: string) =>
    (await screen.findByRole("button", { name: message })).closest<HTMLElement>("[data-row]")!;

it("lists one file's commits with the name it had, and marks a guess", async () => {
    show(viewer, "?section=history&file=docs%2Fnew.pdf");

    const renamed = within(await row("commit a"));
    expect(renamed.getByText("Renamed from docs/old.pdf")).toBeTruthy();
    expect(renamed.queryByText("Probable link")).toBeNull();
    const guessed = within(await row("commit b"));
    expect(guessed.getByText("docs/old.pdf")).toBeTruthy();
    expect(guessed.getByText("Probable link")).toBeTruthy();

    expect(urls()).toEqual(["/api/projects/p1/file-history?ref=main&limit=50&offset=0&path=docs%2Fnew.pdf"]);
});

it("opens the file as it was, by today's name, in place of the project", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    show(viewer, "?section=history&file=docs%2Fnew.pdf");
    const older = within(await row("commit c"));
    expect(older.queryByRole("button", { name: /in the visualizer/ })).toBeNull();
    fireEvent.click(older.getByRole("button", { name: "Open first.pdf as it was in this commit" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith(
        `/api/projects/p1/file-history/content?path=docs%2Fnew.pdf&commit=${sha("c")}&ref=tip`, "_blank", "noopener",
    ));
});

it("does not offer to open or compare the project where it did not exist", async () => {
    page.path = "docs/new.zip";
    show(viewer, "?section=history&file=docs%2Fnew.zip");
    expect(within(await row("commit a")).getByRole("button", { name: "Base" })).toBeTruthy();
    const older = within(await row("commit b"));
    expect(older.queryByRole("button", { name: "Base" })).toBeNull();
    expect(older.queryByRole("button", { name: /in the visualizer/ })).toBeNull();
});

it("has no content to open where the file was deleted, and says what is left out", async () => {
    page.commits = [commit("a", { path: "docs/new.pdf", removed: true })];
    page.links = [];
    page.in_other_project = true;
    show(viewer, "?section=history&file=docs%2Fnew.pdf");
    const deleted = within(await row("commit a"));
    expect(deleted.getByText("Deleted or renamed here")).toBeTruthy();
    expect(deleted.queryByRole("link")).toBeNull();
    expect(screen.getByText(/history is in another project/)).toBeTruthy();
});

it("opens a sheet in the Visualizers, and a circuit that is not in the design over the page", async () => {
    page.path = "hw/power.kicad_sch";
    page.commits = [commit("a", { path: "hw/power.kicad_sch" })];
    show(viewer, "?section=history&file=hw%2Fpower.kicad_sch");
    const open = await screen.findByRole("button", { name: "Open power.kicad_sch as it was in this commit" });
    summary.outside_design = true;
    summary.path = "hw/power.kicad_sch";
    fireEvent.click(open);
    expect((await screen.findByRole("dialog")).textContent).toContain("hw/power.kicad_sch");
    expect(openVisualizer).not.toHaveBeenCalled();
    cleanup();

    summary.outside_design = false;
    show(viewer, "?section=history&file=hw%2Fpower.kicad_sch");
    fireEvent.click(await screen.findByRole("button", { name: "Open power.kicad_sch as it was in this commit" }));
    await waitFor(() => expect(openVisualizer).toHaveBeenCalledWith(sha("a"), "sch", "hw/power.kicad_sch"));
});

it("goes up to the commit being viewed, and back to all commits", async () => {
    show(viewer, `?section=history&file=docs%2Fnew.pdf&commit=${sha("c")}`);
    fireEvent.click(await screen.findByRole("button", { name: "Show all commits" }));
    expect(await screen.findByRole("button", { name: "commit d" })).toBeTruthy();
    expect(urls()[0]).toContain(`file-history?ref=${sha("c")}`);
    expect(urls().at(-1)).toContain("/commits?ref=main");
    expect(screen.getByRole("status").textContent).toBe(`?section=history&commit=${sha("c")}`);
});

it("starts from a file of a commit", async () => {
    show(viewer, "?section=history");
    fireEvent.click(await screen.findByRole("button", { name: "commit d" }));
    fireEvent.click(await screen.findByRole("link", { name: "File history of new.pdf" }));
    await waitFor(() => expect(urls().some((url) => url.includes("/file-history?"))).toBe(true));
    expect(screen.getByRole("status").textContent).toBe("?section=history&show=files&file=docs%2Fnew.pdf");
    expect(await screen.findByRole("navigation", { name: "Project files" })).toHaveTextContent("new.pdf");
});

it("starts from a document, which says who changed it last", async () => {
    show(<DocumentationBrowser projectId="p1" />, "?section=documentation&branch=main&since=v1&deleted=1&folder=hw");
    expect(await screen.findByText(/Ada, /)).toBeTruthy();
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
        "/project/p1?section=history&branch=main&show=files&file=hw%2Fdocs%2Fplan.pdf",
    ]);
});

it("reads a Markdown file with its formatting, as it was in the commit", async () => {
    page.path = "docs/notes.md";
    page.commits = [commit("a", { path: "docs/notes.md" })];
    page.links = [];
    show(viewer, "?section=history&file=docs%2Fnotes.md");
    fireEvent.click(within(await row("commit a")).getByRole("button", { name: "Open notes.md as it was in this commit" }));
    expect((await screen.findByRole("dialog")).textContent).toBe(
        `docs/notes.md /api/projects/p1/file-history/content?path=docs%2Fnotes.md&commit=${sha("a")}&ref=tip `
        + `/api/projects/p1/commits/${sha("a")}/file?path=docs%2Fa.png&ref=tip`,
    );
});
