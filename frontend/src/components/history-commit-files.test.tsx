import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { HistoryViewer } from "./history-viewer";

const api = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/api")>()),
    fetchJson: api.fetchJson,
}));

function commit(letter: string, extra = {}) {
    return {
        hash: letter.repeat(7), full_hash: letter.repeat(40), author: "A", email: "a@example.com",
        date: "2026-03-01T10:00:00Z", message: `commit ${letter}`, ...extra,
    };
}

const files = ["old/top.kicad_sch", "old/notes.pdf"].map((path) => ({
    path, filename: path.split("/")[1], status: "modified", additions: 1, deletions: 0,
}));

function show(summaryFiles: object[], onOpenVisualizer = vi.fn()) {
    api.fetchJson.mockImplementation(async (url: string) => {
        if (url.includes("/releases")) return { releases: [] };
        if (url.includes("/summary")) return { files: summaryFiles };
        return {
            commits: [commit("a"), commit("b", { earlier_project_file: "old/top.kicad_pro" })],
            resolved_ref_sha: "tip",
        };
    });
    render(
        <MemoryRouter>
            <TooltipProvider>
                <HistoryViewer
                    projectId="p1" onViewCommit={vi.fn()} onOpenVisualizer={onOpenVisualizer} canCompareDiffs canComment={false}
                />
            </TooltipProvider>
        </MemoryRouter>,
    );
}

afterEach(() => vi.restoreAllMocks());

it("offers to open and compare only the commits in which the project has its name", async () => {
    show(files);
    expect(await screen.findByText("Project was old/top.kicad_pro")).toBeTruthy();

    expect(screen.getByRole("button", { name: "Open commit aaaaaaa in the visualizer" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open commit bbbbbbb in the visualizer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open commit bbbbbbb in KiCad" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Base" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Compare" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "View commit bbbbbbb in history" })).toBeTruthy();
});

it("lists the files of an earlier commit, and opens only those a browser can show", async () => {
    show(files);
    fireEvent.click(await screen.findByRole("button", { name: "commit b" }));
    expect(await screen.findByText("top.kicad_sch")).toBeTruthy();
    expect(screen.queryByTitle("Open top.kicad_sch at this commit")).toBeNull();
    expect(screen.getByTitle("Open notes.pdf in a new tab")).toBeTruthy();
});

it("reads the commits from before a rename through the revision the history is of", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    show(files);
    fireEvent.click(await screen.findByRole("button", { name: "commit b" }));
    fireEvent.click(await screen.findByTitle("Open notes.pdf in a new tab"));

    const commitUrl = `/api/projects/p1/commits/${"b".repeat(40)}`;
    expect(api.fetchJson.mock.calls.map(([url]) => url)).toContain(`${commitUrl}/summary?ref=tip`);
    expect(open).toHaveBeenCalledWith(`${commitUrl}/file?path=old%2Fnotes.pdf&ref=tip`, "_blank", "noopener");
});

it("asks for any other commit without a revision", async () => {
    show(files);
    fireEvent.click(await screen.findByRole("button", { name: "commit a" }));
    await screen.findByText("top.kicad_sch");
    expect(api.fetchJson.mock.calls.map(([url]) => url)).toContain(
        `/api/projects/p1/commits/${"a".repeat(40)}/summary`,
    );
});

it("opens a simulation circuit over the page, and the board's schematic in the Visualizers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ detail: "File not found" }, { status: 404 })));
    const onOpenVisualizer = vi.fn();
    const schematic = (path: string, outside_design: boolean) => ({
        path, filename: path.split("/").pop(), status: "modified", additions: 1, deletions: 0, outside_design,
    });
    show([schematic("top.kicad_sch", false), schematic("sim/filter.kicad_sch", true)], onOpenVisualizer);
    fireEvent.click(await screen.findByText("commit a"));
    fireEvent.click(await screen.findByRole("button", { name: /filter\.kicad_sch/ }));
    expect(await screen.findByRole("dialog", { name: "filter.kicad_sch" })).toBeTruthy();
    expect(onOpenVisualizer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(await screen.findByRole("button", { name: /top\.kicad_sch/ }));
    expect(onOpenVisualizer).toHaveBeenCalledWith("a".repeat(40), "sch");
    vi.unstubAllGlobals();
});
