import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { HistoryViewer } from "@/components/history-viewer";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ProjectFile } from "./file-tree";

const api = vi.hoisted(() => ({ fetchJson: vi.fn(), startBrowserDownload: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/api")>()),
    fetchJson: api.fetchJson,
}));
vi.mock("@/lib/browser-download", () => ({ startBrowserDownload: api.startBrowserDownload }));

const HEAD = "a".repeat(40);
const file = (path: string, more: Partial<ProjectFile> = {}): ProjectFile =>
    ({ path, kind: "file", size: 2048, commit: HEAD, available: true, outside_design: false, ...more });
const listing = {
    resolved_commit: HEAD,
    folder: "hw",
    project_folder: "hw",
    files: [
        file("main.kicad_pro"), file("main.kicad_pcb"), file("panel.kicad_pcb"), file("power.kicad_sch"),
        file("case/lid.step"), file("case/big.step", { available: false }), file("docs/manual.pdf"), file("notes.txt"),
        file("lib", { kind: "submodule", size: null, available: false }),
    ],
    commits: [{ hash: HEAD, author: "Ann", date: "2026-03-01T10:00:00Z", message: "Add the case" }],
};
const around = {
    ...listing,
    folder: "",
    files: [
        ...listing.files.map((item) => ({ ...item, path: `hw/${item.path}` })),
        file("README.md"), file("shared/amp.kicad_sch"), file("panel/panel.kicad_pcb"), file("panel/report.html"),
    ],
};
const commit = (message: string, more = {}) => ({
    hash: HEAD.slice(0, 7), full_hash: HEAD, author: "Ann", email: "", date: "2026-03-01T10:00:00Z", message, ...more,
});

const OLD = "b".repeat(40);
const gone = { path: "hw/case/old.step", last_version: { commit: OLD, path: "hw/case/old.step" } };
const changes = {
    since: OLD,
    since_project_folder: "hw",
    resolved_commit: HEAD,
    folder: "hw",
    files: [
        { path: "hw/case/old.step", change: "removed", earlier_path: null },
        { path: "hw/main.kicad_pcb", change: "modified", earlier_path: null },
        { path: "hw/power.kicad_sch", change: "renamed", earlier_path: "hw/supply.kicad_sch" },
        { path: "hw/notes.txt", change: "modified", earlier_path: null },
    ],
};

let search = "";
function Where() {
    search = useLocation().search;
    return null;
}

const onOpenVisualizer = vi.fn();
function show(at: string) {
    render(
        <MemoryRouter initialEntries={[at]}>
            <TooltipProvider>
                <Where />
                <HistoryViewer
                    projectId="p1"
                    branchRef="origin/main"
                    onViewCommit={vi.fn()}
                    onOpenVisualizer={onOpenVisualizer}
                    canCompareDiffs
                    canComment={false}
                />
            </TooltipProvider>
        </MemoryRouter>,
    );
}

const asked = () => api.fetchJson.mock.calls.map(([url]) => new URL(url as string, "http://x"));
const lastAsked = (end: string) => asked().filter((url) => url.pathname.endsWith(end)).at(-1)?.searchParams;
const files = async () => within(await screen.findByRole("navigation", { name: "Project files" }));
const switchTo = async (view: "Commits" | "Files") =>
    fireEvent.click(await within(await screen.findByRole("group", { name: "History view" })).findByRole("button", { name: view }));

beforeEach(() => {
    vi.clearAllMocks();
    api.fetchJson.mockImplementation(async (url: string) => {
        if (url.includes("/project-files/changes")) return changes;
        if (url.includes("/project-files/deleted")) return { files: ["hw/case/old.step", "before/old.kicad_sch"] };
        if (url.includes("/project-files")) return url.includes("folder=") ? around : listing;
        if (url.includes("/releases")) {
            const release = { commit_hash: "aaaaaaa", full_hash: HEAD, date: "2026-03-01T10:00:00Z", message: "" };
            return { releases: [{ ...release, tag: "v1.0" }, { ...release, tag: "fab-1" }] };
        }
        if (url.includes("/file-history")) {
            const path = new URL(url, "http://x").searchParams.get("path")!;
            if (path === gone.path) return { ...gone, links: [], commits: [commit("Remove the old case", { path, removed: true })] };
            return { path, links: [], commits: [commit(`of ${path}`, { path, project_present: true })] };
        }
        return { commits: [commit(url.includes("folder=") ? "of the folder" : "every commit")] };
    });
});

describe("the files of History", () => {
    it("goes back and forth without reading again, and finds the selection where it was", async () => {
        show("/?section=history");
        await screen.findByText("every commit");
        expect(lastAsked("/project-files")).toBeUndefined();

        await switchTo("Files");
        fireEvent.click((await files()).getByRole("button", { name: "notes.txt" }));
        await screen.findByText("of hw/notes.txt");
        expect(lastAsked("/project-files")?.get("commit")).toBe("origin/main");
        const reads = asked().length;

        await switchTo("Commits");
        expect(search).toBe("?section=history");
        expect(screen.getByText("every commit")).toBeTruthy();
        await switchTo("Files");
        expect(new URLSearchParams(search).get("file")).toBe("hw/notes.txt");
        expect(screen.getByText("of hw/notes.txt")).toBeTruthy();
        expect(asked()).toHaveLength(reads);
    });

    it("keeps the releases above both views", async () => {
        show("/?section=history&show=files&file=hw/notes.txt");
        await screen.findByText("of hw/notes.txt");
        expect(screen.getByText("v1.0")).toBeTruthy();
        await switchTo("Commits");
        expect(screen.getByText("v1.0")).toBeTruthy();
    });

    it("lists the commits of a file, and of a folder at the commit being viewed", async () => {
        show(`/?section=history&show=files&commit=${HEAD}`);
        const tree = await files();
        expect(lastAsked("/project-files")?.get("commit")).toBe(HEAD);

        fireEvent.click(tree.getByRole("button", { name: "case" }));
        await screen.findByText("of the folder");
        expect(lastAsked("/commits")?.get("folder")).toBe("hw/case");
        expect(lastAsked("/commits")?.get("ref")).toBe(HEAD);
        expect(tree.getByRole("button", { name: "case" }).getAttribute("aria-expanded")).toBe("true");

        fireEvent.click(tree.getByRole("button", { name: "lid.step" }));
        await screen.findByText("of hw/case/lid.step");
        expect(new URLSearchParams(search).get("folder")).toBeNull();

        fireEvent.click(screen.getByRole("button", { name: "Show all commits" }));
        await waitFor(() => expect(screen.getByText("every commit")).toBeTruthy());
    });

    it("finds a file outside the configured folders, and downloads it as it is in the revision", async () => {
        show("/?section=history&show=files");
        await files();
        fireEvent.change(screen.getByRole("searchbox", { name: "Find a file" }), { target: { value: "lid" } });
        const found = (await files()).getAllByRole("button");
        expect(found).toHaveLength(1);
        fireEvent.click(found[0]);

        fireEvent.click(await screen.findByRole("button", { name: "Download" }));
        const [url, name] = api.startBrowserDownload.mock.calls[0];
        expect(name).toBe("lid.step");
        expect(Object.fromEntries(new URL(url, "http://x").searchParams)).toEqual({ path: "case/lid.step", commit: HEAD });
        // Models open in Prism's own viewer.
        expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
    });

    it("opens the selected file, now or at one of its commits", async () => {
        show("/?section=history&show=files&file=hw/main.kicad_pcb");
        fireEvent.click(await screen.findByRole("button", { name: "Open" }));
        expect(onOpenVisualizer).toHaveBeenLastCalledWith(HEAD, "pcb", undefined);
        const tree = await files();
        fireEvent.click(tree.getByRole("button", { name: "power.kicad_sch" }));
        fireEvent.click(await screen.findByRole("button", { name: "Open power.kicad_sch as it was in this commit" }));
        await waitFor(() => expect(onOpenVisualizer).toHaveBeenLastCalledWith(HEAD, "sch", "power.kicad_sch"));
        expect(lastAsked("/summary")).toBeUndefined();

        // The Visualizers would show the project's own layout in the place of this one.
        fireEvent.click(tree.getByRole("button", { name: "panel.kicad_pcb" }));
        fireEvent.click(await screen.findByRole("button", { name: "Download panel.kicad_pcb as it was in this commit" }));
        await waitFor(() => expect(api.startBrowserDownload.mock.lastCall?.[1]).toBe("panel.kicad_pcb"));
        expect(screen.queryByRole("button", { name: "Open" })).toBeNull();
        expect(onOpenVisualizer).toHaveBeenCalledTimes(2);

        fireEvent.click(tree.getByRole("button", { name: "docs" }));
        fireEvent.click(tree.getByRole("button", { name: "manual.pdf" }));
        expect((await screen.findByRole("link", { name: "Open" })).getAttribute("target")).toBe("_blank");
    });

    it.each([
        ["hw/case/big.step", /not downloaded to the server/],
        ["hw/lib", /A submodule/],
        ["hw/gone.txt", "Not in this revision"],
        ["old/case/lid.step", "Not in this revision"],
    ])("says why %s cannot be downloaded", async (path, reason) => {
        show(`/?section=history&show=files&file=${path}`);
        await screen.findByText(reason);
        expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
    });

    it("goes up to the repository and back, with the way to the project open", async () => {
        show("/?section=history&show=files&file=hw/notes.txt");
        const path = within(await screen.findByRole("navigation", { name: "Folder" }));
        expect(path.getAllByRole("button").map((button) => button.textContent)).toEqual(["Repository", "hw"]);
        expect(path.getByRole("button", { name: "hw" }).getAttribute("aria-current")).toBe("location");

        fireEvent.click(path.getByRole("button", { name: "Repository" }));
        await screen.findByRole("button", { name: "README.md" });
        const tree = await files();
        expect(lastAsked("/project-files")?.get("folder")).toBe("");
        expect(Object.fromEntries(new URLSearchParams(search))).toMatchObject({ root: "/", file: "hw/notes.txt" });
        expect(tree.getByRole("button", { name: "notes.txt" }).getAttribute("aria-current")).toBe("true");

        // The place is still there after a look at the commits.
        await switchTo("Commits");
        expect(search).toBe("?section=history");
        await switchTo("Files");
        expect(new URLSearchParams(search).get("root")).toBe("/");

        fireEvent.click(path.getByRole("button", { name: "hw" }));
        await waitFor(() => expect(screen.queryByRole("button", { name: "README.md" })).toBeNull());
        expect(new URLSearchParams(search).get("root")).toBeNull();
    });

    it("reads a file outside the project from the repository, and does not open it as part of the project", async () => {
        show("/?section=history&show=files&root=/&file=panel/panel.kicad_pcb");
        fireEvent.click(await screen.findByRole("button", { name: "Download" }));
        expect(Object.fromEntries(new URL(api.startBrowserDownload.mock.calls[0][0], "http://x").searchParams))
            .toEqual({ path: "panel/panel.kicad_pcb", commit: HEAD, folder: "" });
        expect(screen.queryByRole("button", { name: "Open" })).toBeNull();
        expect(await screen.findByRole("button", { name: "Download panel.kicad_pcb as it was in this commit" })).toBeTruthy();

        const tree = await files();
        fireEvent.click(tree.getByRole("button", { name: "report.html" }));
        expect((await screen.findByRole("link", { name: "Open" })).getAttribute("href")).toContain("/project-files/content?");
        fireEvent.click(tree.getByRole("button", { name: "shared" }));
        fireEvent.click(tree.getByRole("button", { name: "amp.kicad_sch" }));
        fireEvent.click(await screen.findByRole("button", { name: "Open" }));
        expect(onOpenVisualizer).not.toHaveBeenCalled();
    });

    it("lists what changed since a commit, and compares a sheet with it", async () => {
        show(`/?section=history&show=files&since=${OLD}`);
        const tree = await files();
        expect(lastAsked("/changes")?.get("since")).toBe(OLD);
        expect(screen.getByRole("combobox", { name: "Files to show" }).textContent).toBe("Changed since bbbbbbb");
        // The folders are open: the point of the list is what is in them.
        expect(tree.getAllByRole("button").map((button) => button.textContent)).toEqual([
            "case", "old.stepDeleted", "main.kicad_pcbModified", "notes.txtModified",
            "power.kicad_schwas supply.kicad_schRenamed",
        ]);

        fireEvent.click(tree.getByRole("button", { name: /notes.txt/ }));
        await screen.findByText("of hw/notes.txt");
        fireEvent.click(await screen.findByTitle("Compare with bbbbbbb"));
        expect(Object.fromEntries(new URLSearchParams(search)))
            .toMatchObject({ file: "hw/notes.txt", versions: `${OLD}..${HEAD}`, since: OLD });
        const comparison = within(await screen.findByRole("dialog", { name: "notes.txt" }));
        fireEvent.click(comparison.getByRole("button", { name: "Close" }));
        expect(new URLSearchParams(search).has("versions")).toBe(false);
        fireEvent.click(tree.getByRole("button", { name: /power.kicad_sch/ }));
        fireEvent.click(await screen.findByTitle("Compare with bbbbbbb"));
        expect(Object.fromEntries(new URLSearchParams(search)))
            .toMatchObject({ base: OLD, compare: HEAD, diff: "sch", document: "power.kicad_sch", since: OLD });
    });

    it("finds a deleted file and downloads what it last was", async () => {
        show("/?section=history&show=files&deleted=1");
        const tree = await files();
        // One is from the folder the project was in before.
        expect(tree.getAllByRole("button").map((button) => button.textContent))
            .toEqual(["before", "old.kicad_schDeleted", "case", "old.stepDeleted"]);
        fireEvent.click(tree.getByRole("button", { name: /old.kicad_sch/ }));
        expect(new URLSearchParams(search).get("file")).toBe("before/old.kicad_sch");
        // Nothing of that folder is left to list the commits of.
        fireEvent.click(tree.getByRole("button", { name: "before" }));
        expect(new URLSearchParams(search).get("folder")).toBeNull();
        expect(tree.queryByRole("button", { name: /old.kicad_sch/ })).toBeNull();

        fireEvent.click(tree.getByRole("button", { name: /old.step/ }));
        await screen.findByText("Remove the old case");
        fireEvent.click(await screen.findByRole("button", { name: "Download" }));
        const [url, name] = api.startBrowserDownload.mock.calls[0];
        expect(name).toBe("old.step");
        expect(Object.fromEntries(new URL(url, "http://x").searchParams)).toEqual({ path: gone.path, commit: OLD });
    });

    it("names a release with every tag on its commit", async () => {
        show(`/?section=history&show=files&since=${HEAD}`);
        await files();
        expect(screen.getByRole("combobox", { name: "Files to show" }).textContent).toBe("Changed since v1.0, fab-1");
        await switchTo("Commits");
        expect(search).toBe("?section=history");
    });

    it("says when the files cannot be read, and still lists the commits", async () => {
        api.fetchJson.mockImplementation(async (url: string) => {
            if (url.includes("/project-files")) throw new Error("Git ref not found");
            return { commits: [], releases: [] };
        });
        show("/?section=history&show=files");
        expect((await screen.findByRole("alert")).textContent).toBe("Git ref not found");
        await screen.findByText("No commits found");
    });
});
