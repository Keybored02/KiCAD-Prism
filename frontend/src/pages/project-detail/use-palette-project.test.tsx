import { act, renderHook } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { startBrowserDownload } from "@/lib/browser-download";
import type { DesignSearchHit } from "@/lib/design-search";
import { getPaletteProject, type FoundThread } from "@/lib/palette-project";
import { registerProjectViewerState, type ProjectViewerSnapshot } from "@/lib/project-viewer-state";
import type { ProjectSection } from "../project-section-cache";
import { usePaletteProject } from "./use-palette-project";

vi.mock("@/lib/browser-download", () => ({ startBrowserDownload: vi.fn() }));

const ON_SHEET = { schematicRefs: [{ page: "power.kicad_sch" }], pcbRefs: [{}] };
const hit = (kind: "component" | "net", title: string, refs: object): DesignSearchHit => ({
    kind, id: title, title, subtitle: "", score: 1, [kind]: { reference: title, name: title, ...refs },
}) as unknown as DesignSearchHit;
const R1 = hit("component", "R1", ON_SHEET);
const viewer = { selection: null, highlightedNets: [], sch: null, pcb: null };
const SECTIONS = [{ id: "supply" as const, label: "Supply", icon: () => null }];
let withdraw: () => void = () => undefined;

afterEach(() => withdraw());

function mount(active: ProjectSection, search: string) {
    const onSection = vi.fn();
    const hook = renderHook(() => {
        const location = useLocation();
        const { reading } = usePaletteProject({
            projectId: "p1", commit: "abc", branch: "main", sections: SECTIONS, active, search: new URLSearchParams(search), onSection,
        });
        return { search: location.search, reading };
    }, { wrapper: ({ children }) => <MemoryRouter initialEntries={["/project/p1"]}>{children}</MemoryRouter> });
    const query = () => Object.fromEntries(new URLSearchParams(hook.result.current.search));
    return { ...hook, onSection, query };
}

describe("usePaletteProject", () => {
    it("opens a component on its sheet, and keeps the branch, the revision and the variant", () => {
        const { query } = mount("history", "section=history&branch=dev&commit=old&variant=lite&base=a&compare=b&tab=pcb");
        act(() => getPaletteProject()?.openInDesign(R1));
        expect(query()).toEqual({ section: "visualizers", tab: "sch", sel: "R1", branch: "dev", commit: "old", variant: "lite" });
    });

    it("opens the board for a part that is only there, and a net on its sheet", () => {
        const { query } = mount("overview", "");
        act(() => getPaletteProject()?.openInDesign(hit("component", "H1", { pcbRefs: [{}] })));
        expect(query()).toEqual({ section: "visualizers", tab: "pcb", sel: "H1" });
        act(() => getPaletteProject()?.openInDesign(hit("net", "VBUS", ON_SHEET)));
        expect(query()).toEqual({ section: "visualizers", tab: "sch", sel: "VBUS" });
    });

    it("selects in the viewer on screen, without a new address", () => {
        const pick = vi.fn();
        withdraw = registerProjectViewerState(() => ({ ...viewer, tab: "3d", pick, openTab: vi.fn() }));
        const { query } = mount("visualizers", "section=visualizers");
        act(() => getPaletteProject()?.openInDesign(R1));
        expect(pick).toHaveBeenCalledWith(R1);
        expect(query()).toEqual({});
    });

    it("brings a viewer behind another section to the board it was on, or to the schematic", () => {
        const openTab = vi.fn();
        let tab = "pcb";
        withdraw = registerProjectViewerState(() => ({ ...viewer, tab, pick: vi.fn(), openTab }));
        const { query } = mount("supply", "section=supply");
        act(() => getPaletteProject()?.openInDesign(R1));
        expect(openTab).toHaveBeenLastCalledWith("pcb");
        expect(query().tab).toBe("pcb");
        tab = "3d";
        act(() => getPaletteProject()?.openInDesign(R1));
        expect(openTab).toHaveBeenLastCalledWith("sch");
    });

    describe("a file", () => {
        const found = { resolved_commit: "abc", folder: "hw", project_file: "hw/main.kicad_pro" };
        const open = (path: string, more = {}, place: "file" | "history" = "file") => act(() => getPaletteProject()?.openFile(
            { path, earlier_name: null, available: true, outside_design: false, ...more }, found, place,
        ));

        it("opens where Prism shows it", () => {
            const { query, result } = mount("overview", "commit=old");
            open("sheets/power.kicad_sch");
            expect(query()).toEqual({ section: "visualizers", tab: "sch", page: "sheets/power.kicad_sch", commit: "old" });
            open("main.kicad_pcb");
            expect(query()).toEqual({ section: "visualizers", tab: "pcb", commit: "old" });
            expect(result.current.reading).toBeNull();
            open("docs/notes.md");
            expect(result.current.reading).toEqual({ folder: "hw", project_folder: "hw", resolved_commit: "abc", path: "docs/notes.md" });
        });

        it("opens in the browser, or is downloaded, when Prism has no viewer for it", () => {
            const page = vi.spyOn(window, "open").mockReturnValue(null);
            mount("overview", "");
            open("docs/a b.pdf");
            expect(page).toHaveBeenCalledWith("/api/projects/p1/project-files/content?path=docs%2Fa+b.pdf&commit=abc", "_blank", "noopener");
            open("fab/out.zip");
            expect(startBrowserDownload).toHaveBeenCalledWith("/api/projects/p1/project-files/content?path=fab%2Fout.zip&commit=abc", "out.zip");
            page.mockRestore();
        });

        it("shows its history when asked, or when the server cannot read it", () => {
            const { query } = mount("overview", "branch=dev&show=files&folder=x");
            const history = { section: "history", show: "files", file: "hw/docs/notes.md", branch: "dev" };
            open("docs/notes.md", {}, "history");
            expect(query()).toEqual(history);
            open("big.step", { available: false });
            expect(query()).toEqual({ ...history, file: "hw/big.step" });
        });

        it("goes back to a sheet that the address already names", () => {
            const showPage = vi.fn();
            const sch = { showPage } as unknown as ProjectViewerSnapshot["sch"];
            withdraw = registerProjectViewerState(() => ({ ...viewer, sch, tab: "sch", pick: vi.fn(), openTab: vi.fn() }));
            mount("visualizers", "section=visualizers&tab=sch&page=power.kicad_sch");
            open("power.kicad_sch");
            expect(showPage).toHaveBeenCalledWith("power.kicad_sch");
        });
    });

    it("opens a comment on the design or on its comparison, without the review list", () => {
        const openTab = vi.fn();
        withdraw = registerProjectViewerState(() => ({ ...viewer, tab: "sch", pick: vi.fn(), openTab }));
        const { query } = mount("review", "section=review&review=status%3Dopen&commit=old");
        const thread = { id: "c1", context: "PCB", scope: "canvas" } as FoundThread;
        act(() => getPaletteProject()?.openThread(thread));
        expect(query()).toEqual({ section: "visualizers", tab: "pcb", comment: "c1", commit: "old" });
        expect(openTab).toHaveBeenCalledWith("pcb");
        act(() => getPaletteProject()?.openThread({ ...thread, scope: "comparison", baseCommit: "b", compareCommit: "c", comparisonDomain: "SCH" }));
        expect(query()).toMatchObject({ base: "b", compare: "c", diff: "sch", comment: "c1" });
        expect(openTab).toHaveBeenCalledOnce();
    });

    it("opens a release at its commit, and withdraws with the page", () => {
        const { query, unmount, onSection } = mount("overview", "commit=old&branch=dev");
        act(() => getPaletteProject()?.openCommit("new", "history"));
        expect(query()).toEqual({ section: "history", commit: "new", branch: "dev" });
        getPaletteProject()?.sections[0].open();
        expect(onSection).toHaveBeenCalledWith("supply");
        unmount();
        expect(getPaletteProject()).toBeNull();
    });
});
