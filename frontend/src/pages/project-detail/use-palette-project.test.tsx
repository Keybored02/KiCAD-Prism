import { act, renderHook } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DesignSearchHit } from "@/lib/design-search";
import { getPaletteProject } from "@/lib/palette-project";
import { registerProjectViewerState } from "@/lib/project-viewer-state";
import type { ProjectSection } from "../project-section-cache";
import { usePaletteProject } from "./use-palette-project";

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
        usePaletteProject({ projectId: "p1", commit: "abc", branch: "main", sections: SECTIONS, active, search: new URLSearchParams(search), onSection });
        return location;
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
