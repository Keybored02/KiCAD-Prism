import { FileText, History } from "lucide-react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { registerPaletteProject, type PaletteProject } from "@/lib/palette-project";
import { forgetServerState } from "@/lib/server-state";
import type { User } from "@/types/auth";
import { CommandPalette } from "./command-palette";

vi.mock("@/hooks/use-workspace-data", () => ({
    useWorkspaceProjects: () => [{ id: "other", name: "Other board", path: "/other", description: "" }],
}));

const VIEWER: User = { id: "u", email: "v@example.com", name: "V", role: "viewer", avatar_url: null } as unknown as User;
const component = (reference: string, value: string) => ({ componentUid: reference, reference, value, schematicRefs: [{ page: "main.kicad_sch" }] });
const INDEX = {
    components: [...Array.from({ length: 12 }, (_, index) => component(`U1${index}`, "MCU")), component("U1", "ECP5")],
    nets: [{ netUid: "n1", name: "VBUS_IN" }, { netUid: "n2", name: "/PHY/VBUS" }],
};
const RELEASES = { releases: [{ tag: "r1.4.0", full_hash: "c".repeat(40), date: "2026-01-02T00:00:00Z" }], has_more: false };

const ANSWER = {
    resolved_commit: "abc", folder: "hw", project_file: "hw/main.kicad_pro",
    files: [
        { path: "docs/Ripple.md", earlier_name: null, available: true, outside_design: false },
        { path: "sheets/buck.kicad_sch", earlier_name: "ripple.kicad_sch", available: true, outside_design: false },
    ],
    commits: [
        { hash: "d".repeat(40), author: "Ann", date: "2026-02-03T00:00:00Z", message: "Fix the ripple", earlier_project_file: null },
        { hash: "e".repeat(40), author: "Ann", date: "2020-02-03T00:00:00Z", message: "Ripple", earlier_project_file: "hw/old.pro" },
    ],
    comments: [
        { id: "c1", author: "Ada", timestamp: "2026-03-04T00:00:00Z", content: "**Ripple** here?", contentFormat: "md", status: "RESOLVED", context: "PCB" },
    ],
};

let design: () => Response;
let search: () => Response;
let requests: string[];
const openHistory = vi.fn();
let project: PaletteProject;
let withdraw: () => void;

beforeAll(() => {
    Element.prototype.scrollIntoView = () => undefined;
});

beforeEach(() => {
    requests = [];
    design = () => Response.json(INDEX);
    search = () => Response.json({ ...ANSWER, files: [], commits: [], comments: [] });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        requests.push(url);
        if (url.includes("/semantic-index/identity")) return design();
        if (url.includes("/projects/p1/search?")) return search();
        if (url.includes("/releases")) return Response.json(RELEASES);
        return Response.json({ items: [] });
    }));
    project = {
        projectId: "p1", commit: "abc", branch: "main",
        sections: [{ id: "overview", label: "Overview", icon: FileText, open: vi.fn() }, { id: "history", label: "History", icon: History, open: openHistory }],
        openInDesign: vi.fn(), openCommit: vi.fn(), openFile: vi.fn(), openThread: vi.fn(),
    };
    withdraw = registerPaletteProject(project);
});

afterEach(() => {
    withdraw();
    forgetServerState([]);
    vi.unstubAllGlobals();
});

function mount(open = true) {
    const onOpenChange = vi.fn();
    render(
        <MemoryRouter>
            <CommandPalette open={open} onOpenChange={onOpenChange} user={VIEWER} onShowShortcuts={vi.fn()} onLogout={vi.fn()} />
        </MemoryRouter>,
    );
    return onOpenChange;
}
const box = () => screen.getByRole("textbox", { name: "Search commands" });
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const rows = () => within(screen.getByRole("listbox")).queryAllByRole("option").map((row) => row.textContent ?? "");
const enter = (init = {}) => fireEvent.keyDown(box(), { key: "Enter", ...init });

describe("the palette on a project page", () => {
    it("starts with the project's sections and opens one", () => {
        const onOpenChange = mount();
        expect(rows().slice(0, 3)).toEqual(["Overview", "History", "Projects"]);
        expect(screen.getByText("In this project")).toBeInTheDocument();
        fireEvent.keyDown(box(), { key: "ArrowDown" });
        enter();
        expect(openHistory).toHaveBeenCalledOnce();
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it("puts the component with the exact name first, then a short list of the others", async () => {
        mount();
        type("u1");
        await waitFor(() => expect(rows()[0]).toMatch(/^U1ECP5/));
        expect(rows().filter((row) => row.startsWith("U1"))).toHaveLength(8);
        enter();
        expect(project.openInDesign).toHaveBeenCalledWith(expect.objectContaining({ kind: "component", title: "U1" }));
    });

    it("finds a net", async () => {
        mount();
        type("vbus");
        expect(await screen.findByText("Nets")).toBeInTheDocument();
        expect(rows()).toEqual(expect.arrayContaining(["VBUS_IN", "/PHY/VBUS"]));
    });

    it("finds a release, and opens it in History or in Visualizers", async () => {
        mount();
        await waitFor(() => expect(requests.some((url) => url.includes("ref=main"))).toBe(true));
        expect(rows().some((row) => row.startsWith("r1.4.0"))).toBe(false);
        type("r1.4");
        await waitFor(() => expect(rows()[0]).toMatch(/^r1\.4\.0/));
        enter();
        expect(project.openCommit).toHaveBeenLastCalledWith("c".repeat(40), "history");
        type("r1.4");
        await waitFor(() => expect(rows()[0]).toMatch(/^r1\.4\.0/));
        enter({ ctrlKey: true });
        expect(project.openCommit).toHaveBeenLastCalledWith("c".repeat(40), "visualizers");
    });

    it("finds files, commits and comments, and opens each", async () => {
        search = () => Response.json(ANSWER);
        mount();
        type("ripple");
        await screen.findByText("Files");
        const url = requests.find((each) => each.includes("/search?"));
        expect(Object.fromEntries(new URL(url!, "http://x").searchParams)).toEqual({ q: "ripple", limit: "8", commit: "abc", ref: "main" });
        const found = rows();
        expect(found.slice(0, 5)).toEqual([
            "Ripple.mddocs", "buck.kicad_schwas ripple.kicad_sch",
            expect.stringMatching(/^Fix the rippleddddddd · /), expect.stringMatching(/^Rippleeeeeeee · /),
            expect.stringMatching(/^Ripple here\?Resolved · Ada · /),
        ]);
        const pick = (row: number, init = {}) => {
            for (let step = 0; step < row; step += 1) fireEvent.keyDown(box(), { key: "ArrowDown" });
            enter(init);
        };
        const again = async () => {
            type("ripple");
            await screen.findByText("Files");
        };
        pick(1);
        expect(project.openFile).toHaveBeenLastCalledWith(ANSWER.files[1], ANSWER, "file");
        await again();
        pick(0, { ctrlKey: true });
        expect(project.openFile).toHaveBeenLastCalledWith(ANSWER.files[0], ANSWER, "history");
        await again();
        pick(2);
        expect(project.openCommit).toHaveBeenLastCalledWith("d".repeat(40), "history");
        // A KiCad 5 project does not open in Visualizers.
        await again();
        pick(3, { ctrlKey: true });
        expect(project.openCommit).toHaveBeenCalledOnce();
        type("");
        await again();
        pick(4);
        expect(project.openThread).toHaveBeenLastCalledWith(ANSWER.comments[0]);
    });

    it("finds a sheet as a file, not as every component on it", async () => {
        const fields = { Sheetfile: "power.kicad_sch", Sheetname: "Power", Note: "" };
        design = () => Response.json({ ...INDEX, components: [
            { ...component("R7", "10k"), fields }, { ...component("Q7", "PMOS"), fields: { ...fields, Note: "Power MOSFET" } },
        ] });
        search = () => Response.json({ ...ANSWER, files: [{ ...ANSWER.files[0], path: "power.kicad_sch" }], commits: [], comments: [] });
        mount();
        type("power");
        await screen.findByText("Files");
        expect(rows().slice(0, 2)).toEqual(["power.kicad_sch", "Q7PMOS"]);
        type("power.kicad");
        await waitFor(() => expect(rows()[0]).toBe("power.kicad_sch"));
    });

    it("works without the server's answer", async () => {
        search = () => Response.json({ detail: "Commit not found" }, { status: 404 });
        mount();
        type("vbus");
        await waitFor(() => expect(requests.some((url) => url.includes("/search?"))).toBe(true));
        expect(await screen.findByText("Nets")).toBeInTheDocument();
        expect(screen.queryByText("Files")).toBeNull();
    });

    it("works without the design data, and says that it is being prepared", async () => {
        design = () => Response.json({ status: "pending", members: [], retryAfterSeconds: 3 }, { status: 202 });
        mount();
        await waitFor(() => expect(requests.some((url) => url.includes("commit=abc"))).toBe(true));
        expect(screen.queryByRole("status")).toBeNull();
        type("history");
        expect(await screen.findByRole("status")).toHaveTextContent("Components and nets are not ready yet.");
        expect(rows()[0]).toBe("History");
    });

    it("stays quiet about a project that has no design data", async () => {
        design = () => Response.json({ status: "failed", members: [], detail: "this project has no semantic index" }, { status: 422 });
        mount();
        type("zzzz");
        expect(await screen.findByText(/No matches/)).toBeInTheDocument();
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("reads nothing until it is open, and offers nothing after the project is left", () => {
        mount(false);
        expect(requests).toEqual([]);
        act(() => withdraw());
        mount();
        expect(screen.queryByText("In this project")).toBeNull();
        expect(requests.some((url) => url.includes("/projects/p1/"))).toBe(false);
        expect(box()).toHaveAttribute("placeholder", expect.stringMatching(/^Search projects/));
    });
});
