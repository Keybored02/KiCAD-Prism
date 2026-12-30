import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { forgetServerState } from "@/lib/server-state";
import { FakeEcadViewer, fakeEcadViewer } from "@/test/fake-ecad-viewer";
import { AssetsPortal } from "./assets-portal";

const api = vi.hoisted(() => ({ fetchJson: vi.fn(), fetchApi: vi.fn(), fetchChecked: vi.fn(), readApiError: vi.fn() }));
vi.mock("@/lib/api", () => api);
const download = vi.hoisted(() => ({ startBrowserDownload: vi.fn() }));
vi.mock("@/lib/browser-download", () => download);
vi.mock("@/components/repository-models/model-viewport", () => ({ ModelViewport: () => null }));
vi.mock("@/components/fabrication-viewer/fabrication-dialog", () => ({
    FabricationDialog: ({ title, focusFile }: { title: string; focusFile?: string }) => <div role="dialog">{title}: {focusFile}</div>,
}));
function Location() { return <output data-testid="location">{useLocation().search}</output>; }
const file = (path: string) => ({ name: path.split("/").pop(), path, size: 10, is_dir: false, type: path.split(".").pop(), modified_date: "" });
afterEach(() => { cleanup(); forgetServerState([]); vi.resetAllMocks(); });

it("opens a STEP or GLB file in an output folder from its name, through the repository model list", async () => {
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
    // The first is in Design Outputs, the second in the list of 3D models.
    const [step] = await screen.findAllByRole("button", { name: "board.step" });
    const [glb] = screen.getAllByRole("button", { name: "board.glb" });
    fireEvent.click(step);
    expect(screen.getByTestId("location").textContent).toContain("model=sub%2FDesign-Outputs%2Fboard.step");
    fireEvent.click(glb);
    expect(screen.getByTestId("location").textContent).toContain("model=sub%2FDesign-Outputs%2Fboard.glb");
    // Not in the listing at this commit: it opens from the output folder itself.
    fireEvent.click(screen.getByRole("button", { name: "other.stp", hidden: true }));
    expect(await screen.findByRole("dialog", { name: "other.stp" })).toBeTruthy();
    expect(api.fetchApi).toHaveBeenCalledWith(expect.stringMatching(/download\?path=other\.stp&type=design/), expect.anything());
});

it("opens a board file, such as a panel, in the PCB viewer", async () => {
    fakeEcadViewer(); // Registers the fake as <ecad-viewer>.
    const sha = "f".repeat(40);
    api.fetchJson.mockResolvedValue({ commit: sha, outputFolders: {}, items: [] });
    api.fetchApi.mockImplementation(async (url: string) => ({
        ok: true, json: async () => url.includes("type=design") ? [] : [file("usb-panel.kicad_pcb"), file("usb-panel.zip")],
    }));
    api.fetchChecked.mockResolvedValue({ text: async () => "(kicad_pcb)" });
    render(<MemoryRouter><AssetsPortal projectId="p1" commit={sha} /></MemoryRouter>);
    expect(await screen.findByText("usb-panel.zip")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /kicad_pcb/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "usb-panel.kicad_pcb" }));
    expect(await screen.findByRole("dialog", { name: "PCB" })).toBeTruthy();
    await waitFor(() => expect(api.fetchChecked.mock.calls[0]?.[0]).toBe(
        `/api/projects/p1/download?path=usb-panel.kicad_pcb&type=manufacturing&commit=${sha}`,
    ));
    const viewer = await waitFor(() => {
        const element = document.querySelector("ecad-viewer");
        expect(element).toBeInstanceOf(FakeEcadViewer);
        return element as FakeEcadViewer;
    });
    await waitFor(() => expect(viewer.replaceSources).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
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
        "Failed to load design outputs: server errorRetry",
        "Failed to load manufacturing outputs: server errorRetry",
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

it("opens a Gerber or drill file on its layer from its name", async () => {
    api.fetchJson.mockResolvedValue({ commit: "c".repeat(40), outputFolders: {}, items: [] });
    api.fetchApi.mockImplementation(async (url: string) => ({
        ok: true,
        json: async () => url.includes("type=manufacturing") ? [file("board-F_Cu.gtl"), file("board.drl")] : [],
    }));
    render(<MemoryRouter><AssetsPortal projectId="p1" commit={null} /></MemoryRouter>);
    for (const name of ["board-F_Cu.gtl", "board.drl"]) {
        fireEvent.click(await screen.findByRole("button", { name }));
        expect(screen.getByRole("dialog").textContent).toBe(`Manufacturing Outputs: ${name}`);
    }
    // The whole folder has a button of its own.
    expect(screen.getAllByTitle(/Gerber viewer/)).toHaveLength(1);
});

it("opens a PDF, an image or an HTML page from its name", async () => {
    api.fetchJson.mockResolvedValue({ commit: "c".repeat(40), outputFolders: {}, items: [] });
    api.fetchApi.mockImplementation(async (url: string) => ({
        ok: true,
        json: async () => url.includes("type=design") ? ["fab.pdf", "top.png", "ibom.html", "pos.csv", "board.FCStd"].map(file) : [],
    }));
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<MemoryRouter><AssetsPortal projectId="p1" commit="c0ffee" /></MemoryRouter>);

    for (const name of ["fab.pdf", "top.png", "ibom.html"]) {
        fireEvent.click(await screen.findByRole("button", { name }));
        expect(open).toHaveBeenLastCalledWith(
            `/api/projects/p1/download?path=${name}&type=design&inline=true&commit=c0ffee`, "_blank", "noopener,noreferrer",
        );
    }
    expect(screen.queryByRole("button", { name: "board.FCStd" })).toBeNull();

    api.fetchApi.mockResolvedValue({ ok: true, arrayBuffer: async () => new TextEncoder().encode("Ref,Side\nR1,top").buffer });
    fireEvent.click(screen.getByRole("button", { name: "pos.csv" }));
    expect(await screen.findByRole("cell", { name: "R1" })).toBeTruthy();
    expect(open).toHaveBeenCalledTimes(3);
    open.mockRestore();
});

it("saves a file under its own name, without opening a tab", async () => {
    api.fetchJson.mockResolvedValue({ commit: "c".repeat(40), outputFolders: {}, items: [] });
    api.fetchApi.mockImplementation(async (url: string) => ({
        ok: true, json: async () => url.includes("type=design") ? [file("ibom.html")] : [],
    }));
    const open = vi.spyOn(window, "open");
    render(<MemoryRouter><AssetsPortal projectId="p1" /></MemoryRouter>);
    fireEvent.click(await screen.findByTitle("Download"));
    expect(download.startBrowserDownload).toHaveBeenCalledWith("/api/projects/p1/download?path=ibom.html&type=design", "ibom.html");
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
});

it("reads a Markdown file in the page", async () => {
    api.fetchJson.mockResolvedValue({ commit: "c".repeat(40), outputFolders: {}, items: [] });
    api.fetchApi.mockImplementation(async (url: string) => {
        if (url.includes("/download?")) return { ok: true, text: async () => "# Notes" };
        return { ok: true, json: async () => url.includes("type=design") ? [file("sub/notes.md")].map((f) => ({ ...f, path: "notes.md" })) : [] };
    });
    render(<MemoryRouter><AssetsPortal projectId="p1" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "notes.md" }));
    expect(await screen.findByRole("heading", { name: "Notes" })).toBeTruthy();
    expect(api.fetchApi).toHaveBeenLastCalledWith(
        "/api/projects/p1/download?path=notes.md&type=design&inline=true", expect.anything(),
    );
});
