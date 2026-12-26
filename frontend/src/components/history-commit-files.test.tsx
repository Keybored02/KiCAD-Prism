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

function show(summaryFiles: typeof files) {
    api.fetchJson.mockImplementation(async (url: string) => {
        if (url.includes("/releases")) return { releases: [] };
        if (url.includes("/summary")) return { files: summaryFiles };
        return { commits: [commit("a"), commit("b", { earlier_project_file: "old/top.kicad_pro" })] };
    });
    render(
        <MemoryRouter>
            <TooltipProvider>
                <HistoryViewer
                    projectId="p1" onViewCommit={vi.fn()} onOpenVisualizer={vi.fn()} canCompareDiffs canComment={false}
                />
            </TooltipProvider>
        </MemoryRouter>,
    );
}

afterEach(() => vi.clearAllMocks());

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

it("says why the files of another folder are not listed", async () => {
    show([]);
    fireEvent.click(await screen.findByRole("button", { name: "commit b" }));
    expect(await screen.findByText(/The project was in another folder/)).toBeTruthy();
});
