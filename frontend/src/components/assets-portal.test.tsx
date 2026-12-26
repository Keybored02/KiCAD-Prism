import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { forgetServerState } from "@/lib/server-state";
import { AssetsPortal } from "./assets-portal";

const api = vi.hoisted(() => ({ fetchJson: vi.fn(), fetchApi: vi.fn(), readApiError: vi.fn() }));
vi.mock("@/lib/api", () => api);
vi.mock("@/components/repository-models/model-viewport", () => ({ ModelViewport: () => null }));
function Location() { return <output data-testid="location">{useLocation().search}</output>; }
const file = (path: string) => ({ name: path.split("/").pop(), path, size: 10, is_dir: false, type: path.split(".").pop(), modified_date: "" });
afterEach(() => { cleanup(); forgetServerState([]); vi.resetAllMocks(); });

it("previews STEP and GLB files in an output folder through the repository model list", async () => {
    const sha = "c".repeat(40);
    api.fetchApi.mockImplementation(async (url: string) => ({
        ok: true,
        json: async () => url.includes("type=design") ? [file("board.step"), file("board.glb"), file("board.pdf"), file("other.stp")] : [],
    }));
    api.fetchJson.mockResolvedValue({
        commit: sha, outputFolders: { design: "sub/Design-Outputs" },
        items: [{ path: "sub/Design-Outputs/board.step", name: "board.step", sizeBytes: 10 }, { path: "sub/Design-Outputs/board.glb", name: "board.glb", sizeBytes: 10 }],
    });
    render(<MemoryRouter initialEntries={["/?section=assets"]}><AssetsPortal projectId="p1" commit={sha} /><Location /></MemoryRouter>);
    const step = await screen.findByRole("button", { name: "Preview board.step" });
    const glb = screen.getByRole("button", { name: "Preview board.glb" });
    expect(screen.queryByRole("button", { name: "Preview board.pdf" })).toBeNull();
    // Not in the listing at this commit, so nothing to open.
    expect(screen.queryByRole("button", { name: "Preview other.stp" })).toBeNull();
    fireEvent.click(step);
    expect(screen.getByTestId("location").textContent).toContain("model=sub%2FDesign-Outputs%2Fboard.step");
    fireEvent.click(glb);
    expect(screen.getByTestId("location").textContent).toContain("model=sub%2FDesign-Outputs%2Fboard.glb");
});

it("clears stale commit files and shows an error state instead of 'No files found' when fetching fails", async () => {
    const commitA = "a".repeat(40);
    const commitB = "b".repeat(40);
    api.fetchJson.mockResolvedValue({ commit: commitA, outputFolders: {}, items: [] });
    api.fetchApi.mockImplementation(async (url: string) => {
        if (url.includes(commitA)) {
            return {
                ok: true,
                json: async () => url.includes("type=design") ? [file("rev-a.pdf")] : [file("gerbers-a.zip")],
            };
        }
        return { ok: false, status: 500 };
    });
    api.readApiError.mockImplementation(async (_res: Response, fallback: string) => `${fallback}: server error`);

    const { rerender } = render(
        <MemoryRouter initialEntries={["/?section=assets"]}>
            <AssetsPortal projectId="p1" commit={commitA} />
        </MemoryRouter>,
    );

    expect(await screen.findByText("rev-a.pdf")).toBeTruthy();
    expect(screen.getByText("gerbers-a.zip")).toBeTruthy();

    rerender(
        <MemoryRouter initialEntries={["/?section=assets"]}>
            <AssetsPortal projectId="p1" commit={commitB} />
        </MemoryRouter>,
    );

    const alerts = await screen.findAllByRole("alert");
    expect(alerts).toHaveLength(2);
    expect(alerts.map((node) => node.textContent)).toEqual([
        "Failed to load design outputs: server error",
        "Failed to load manufacturing outputs: server error",
    ]);
    expect(screen.queryByText("rev-a.pdf")).toBeNull();
    expect(screen.queryByText("gerbers-a.zip")).toBeNull();
    expect(screen.queryByText("No files found")).toBeNull();
});

it("says which commit a file comes from, and whether the design changed since", async () => {
    const sha = (digit: string) => digit.repeat(40);
    const commits = [
        { hash: sha("c"), author: "Ann", date: "2026-03-03T10:00:00Z", message: "Move the connector" },
        { hash: sha("b"), author: "Bob", date: "2026-03-02T10:00:00Z", message: "Outputs" },
    ];
    api.fetchApi.mockImplementation(async (url: string) => ({
        ok: true,
        json: async () => url.includes("type=design")
            ? [{ ...file("fab"), is_dir: true }, file("fab/old.gbr"), file("fab/new.gbr"), file("notes.md"), file("local.pdf")]
            : [],
    }));
    api.fetchJson.mockImplementation(async (url: string) => {
        if (url.includes("/output-provenance?type=design")) {
            return { commits, files: [
                { path: "fab/old.gbr", commit: sha("b"), outdated_by: sha("c") },
                { path: "fab/new.gbr", commit: sha("c"), outdated_by: null },
                { path: "notes.md", commit: sha("b"), outdated_by: sha("c") },
            ] };
        }
        if (url.includes("/output-provenance")) return { commits: [], files: [] };
        if (url.includes("/releases")) return { releases: [] };
        return { commit: sha("d"), outputFolders: {}, items: [] };
    });
    render(<MemoryRouter initialEntries={["/?section=assets"]}><AssetsPortal projectId="p1" commit={sha("d")} /><Location /></MemoryRouter>);

    // One of the two Gerbers. The notes are written by hand.
    expect(await screen.findByText("1 outdated")).toBeInTheDocument();
    expect(screen.getByText(/1 file is older than the last change to the design/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Generate them again in Workflows" })).toHaveAttribute("href", "/?section=workflows");
    expect(api.fetchJson.mock.calls.map(([url]) => url)).toContain(`/api/projects/p1/output-provenance?type=design&commit=${sha("d")}`);

    fireEvent.click(screen.getByRole("button", { name: "Expand fab" }));
    expect(screen.getAllByText("Outdated")).toHaveLength(1);
    fireEvent.focus(screen.getByText("Outdated"));
    expect((await screen.findByRole("tooltip")).textContent).toMatch(/^The design changed in ccccccc, 3 Mar 2026, .*: Move the connector$/);

    // A file that is not committed has no commit to show.
    expect(screen.getAllByText(/committed in/)).toHaveLength(3);
    fireEvent.click(screen.getByRole("link", { name: "ccccccc" }));
    expect(screen.getByTestId("location").textContent).toBe(`?section=assets&commit=${sha("c")}`);
    // Workflows would not change what an older commit shows.
    expect(screen.queryByRole("link", { name: "Generate them again in Workflows" })).toBeNull();
});

it("renders an error state when the assets fetch rejects", async () => {
    api.fetchJson.mockResolvedValue({ commit: "d".repeat(40), outputFolders: {}, items: [] });
    api.fetchApi.mockRejectedValue(new Error("Network offline"));

    render(
        <MemoryRouter initialEntries={["/?section=assets"]}>
            <AssetsPortal projectId="p1" commit={"d".repeat(40)} />
        </MemoryRouter>,
    );

    const alerts = await screen.findAllByRole("alert");
    expect(alerts).toHaveLength(2);
    expect(alerts[0]?.textContent).toContain("Network offline");
    expect(screen.queryByText("No files found")).toBeNull();
});

it("isolates a rejection or malformed JSON in one pane without clobbering the other pane", async () => {
    api.fetchJson.mockResolvedValue({ commit: "e".repeat(40), outputFolders: {}, items: [] });
    api.fetchApi.mockImplementation(async (url: string) => {
        if (url.includes("type=design")) {
            return {
                ok: true,
                json: async () => {
                    throw new SyntaxError("Unexpected token < in JSON");
                },
            };
        }
        return {
            ok: true,
            json: async () => [file("healthy-gerbers.zip")],
        };
    });

    render(
        <MemoryRouter initialEntries={["/?section=assets"]}>
            <AssetsPortal projectId="p1" commit={"e".repeat(40)} />
        </MemoryRouter>,
    );

    expect(await screen.findByText("healthy-gerbers.zip")).toBeTruthy();
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.textContent).toContain("Unexpected token < in JSON");
});
