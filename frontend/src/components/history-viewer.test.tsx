import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { HistoryViewer } from "./history-viewer";

const api = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/api")>()),
    fetchJson: api.fetchJson,
}));

const SHA = "a".repeat(40);

afterEach(() => vi.clearAllMocks());

describe("HistoryViewer releases", () => {
    it("opens a release in the visualizer, or shows it in history, like a commit", async () => {
        api.fetchJson.mockImplementation(async (url: string) => (url.includes("/releases")
            ? { releases: [{ tag: "v1.0", commit_hash: "aaaaaaa", full_hash: SHA, date: "2026-03-01T10:00:00Z", message: "" }] }
            : { commits: [] }));
        const onOpenVisualizer = vi.fn();
        const onViewCommit = vi.fn();
        render(
            <MemoryRouter>
                <TooltipProvider>
                    <HistoryViewer
                        projectId="p1"
                        onViewCommit={onViewCommit}
                        onOpenVisualizer={onOpenVisualizer}
                        canCompareDiffs={false}
                        canComment={false}
                    />
                </TooltipProvider>
            </MemoryRouter>,
        );

        fireEvent.click(await screen.findByRole("button", { name: "Open release v1.0 in the visualizer" }));
        expect(onOpenVisualizer).toHaveBeenCalledWith(SHA);
        expect(onViewCommit).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole("button", { name: "View release v1.0 in history" }));
        expect(onViewCommit).toHaveBeenCalledWith(SHA);
    });
});

it("marks the commit of the local clone beside its message", async () => {
    const commit = (hash: string, message: string) => ({ hash: hash.slice(0, 7), full_hash: hash, author: "Ann", email: "", date: "2026-03-01T10:00:00Z", message });
    api.fetchJson.mockImplementation(async (url: string) => (url.includes("/releases")
        ? { releases: [] }
        : { commits: [commit(SHA, "Newest"), commit("b".repeat(40), "Checked out")], head: "b".repeat(40) }));
    render(
        <MemoryRouter>
            <TooltipProvider>
                <HistoryViewer projectId="p1" onViewCommit={vi.fn()} onOpenVisualizer={vi.fn()} canCompareDiffs={false} canComment={false} />
            </TooltipProvider>
        </MemoryRouter>,
    );
    const mark = await screen.findByText("Local HEAD");
    expect(mark.previousElementSibling).toBe(screen.getByRole("button", { name: "Checked out" }));
});

it("opens the page with the commit that the address names, and pages on from there", async () => {
    const hash = (index: number) => index.toString(16).padStart(40, "0");
    const asked: URLSearchParams[] = [];
    api.fetchJson.mockImplementation(async (url: string) => {
        if (url.includes("/releases")) return { releases: [] };
        const query = new URL(url, "http://x").searchParams;
        asked.push(query);
        const sought = query.get("containing");
        const offset = sought ? Math.floor(parseInt(sought, 16) / 50) * 50 : Number(query.get("offset"));
        const commits = Array.from({ length: 50 }, (_, index) => ({
            hash: "x", full_hash: hash(offset + index), author: "Ann", email: "", date: "2026-03-01T10:00:00Z", message: `Commit ${offset + index}`,
        }));
        return { commits, offset, limit: 50, has_more: true };
    });
    let go: (to: string) => void = () => undefined;
    const Address = () => {
        go = useNavigate();
        return null;
    };
    render(
        <MemoryRouter initialEntries={[`/?commit=${hash(120)}`]}>
            <TooltipProvider>
                <Address />
                <HistoryViewer projectId="p1" onViewCommit={vi.fn()} onOpenVisualizer={vi.fn()} canCompareDiffs={false} canComment={false} />
            </TooltipProvider>
        </MemoryRouter>,
    );
    expect(await screen.findByText("101–150")).toBeInTheDocument();
    expect(screen.getByText("Commit 120")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("151–200")).toBeInTheDocument();
    expect(asked.at(-1)?.get("offset")).toBe("150");

    // One of this page stays here; one of another page is gone to.
    const before = asked.length;
    act(() => go(`/?commit=${hash(160)}`));
    expect(screen.getByText("151–200")).toBeInTheDocument();
    expect(asked).toHaveLength(before);
    act(() => go(`/?commit=${hash(10)}`));
    expect(await screen.findByText("1–50")).toBeInTheDocument();
    act(() => go("/"));
    expect(screen.getByText("1–50")).toBeInTheDocument();
});
