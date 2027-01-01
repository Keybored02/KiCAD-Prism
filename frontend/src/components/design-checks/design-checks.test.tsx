import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EcadViewerPair } from "@/lib/ecad-viewer";
import { forgetServerState } from "@/lib/server-state";

import type { ViewerRightRailTab } from "../viewer-modes";
import { VisualizerToolbar } from "../visualizer-toolbar";
import type { CheckKind, Violation } from "./check-data";
import { ChecksPanel } from "./checks-panel";
import { OverviewChecks } from "./overview-checks";
import { useShownViolation } from "./use-shown-violation";
import { drawnOn, showViolation, violationTab, violationView } from "./violation-view";

const saved = { versions: ["10.0"], formats: [] };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { "Content-Type": "application/json" },
});
const NOT_RUN = () => json({ detail: "No design checks have run", code: "checks-not-run" }, 404);

const violation = (over: Partial<Violation> = {}): Violation => ({
    id: "drc:0", kind: "drc", rule: "courtyards_overlap", severity: "error", description: "Courtyards overlap", sheet: null, references: ["J3", "FL2"],
    items: [
        { description: "Footprint J3", uuid: "u-j3", x: 150, y: 90 },
        { description: "Footprint FL2", uuid: "u-fl2", x: 148, y: 84 },
    ],
    ...over,
});
const result = (over = {}) => ({
    checksId: "c1", status: "completed", commit: "a".repeat(40), kicadVersion: "10.0.4", kinds: ["erc", "drc"],
    sources: { erc: "job", drc: "release" }, error: null, matched: 1, violations: [violation()],
    summary: {
        byRule: [
            { kind: "drc", rule: "lib_footprint_mismatch", count: 199, bySeverity: { warning: 198, exclusion: 1 } },
            { kind: "drc", rule: "npth_inside_courtyard", count: 300, bySeverity: { exclusion: 300 } },
            { kind: "drc", rule: "courtyards_overlap", count: 1, bySeverity: { error: 1 } },
            { kind: "unconnected", rule: "unconnected_items", count: 2, bySeverity: { error: 2 } },
        ],
    },
    ...over,
});

let documents: object;
let answer: (url: URL) => Response;
let started: unknown[];
let search = "";

function Search() {
    search = useLocation().search;
    return null;
}
const page = (commit: string) => (
    <MemoryRouter initialEntries={["/project/p1?branch=main"]}>
        <OverviewChecks key={commit} projectId="p1" commit={commit} />
        <Search />
    </MemoryRouter>
);

beforeEach(() => {
    documents = { pcb: saved, schematic: saved };
    answer = NOT_RUN;
    started = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
        const url = new URL(input, "http://x");
        if (url.pathname.endsWith("/kicad-versions")) return json(documents);
        if (init?.method !== "POST") return answer(url);
        started.push(JSON.parse(String(init.body)));
        return json({ status: "queued" });
    }));
});
afterEach(() => {
    vi.useRealTimers();
    forgetServerState(["project"]);
    vi.unstubAllGlobals();
});

describe("the design checks of Overview", () => {
    it("shows the counts of the revision on screen, never those of another", async () => {
        answer = (url) => (url.searchParams.get("revision") === "new" ? json(result()) : NOT_RUN());
        const view = render(page("new"));
        expect((await screen.findByRole("button", { name: /DRC/ })).textContent).toBe("DRC3 errors198 warnings");
        expect(screen.getByRole("button", { name: /ERC/ }).textContent).toBe("ERCNo violations");

        view.rerender(page("old"));
        expect(await screen.findByRole("button", { name: "Run ERC and DRC" })).toBeTruthy();
        expect(screen.queryByText(/errors/)).toBeNull();
        expect(started).toEqual([]);
    });

    it("runs them on a click, and shows the counts when they are done", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        render(page("new"));
        const run = await screen.findByRole("button", { name: "Run ERC and DRC" });
        answer = () => json(result({ status: "running", kinds: [], summary: { byRule: [] } }));
        fireEvent.click(run);
        expect(await screen.findByText("Running ERC and DRC…")).toBeTruthy();
        await waitFor(() => expect(started).toEqual([{ revision: "new" }]));

        answer = () => json(result());
        await vi.advanceTimersByTimeAsync(3100);
        expect(await screen.findByRole("button", { name: /DRC/ })).toBeTruthy();
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("says why a run failed, and offers another", async () => {
        answer = () => json(result({ status: "failed", error: "kicad-cli-unavailable", kinds: [], summary: { byRule: [] } }));
        render(page("new"));
        expect(await screen.findByText("The run failed (kicad-cli-unavailable)")).toBeTruthy();
        expect(screen.getByRole("button", { name: "Run again" })).toBeTruthy();
    });

    it("asks only for what the project has", async () => {
        documents = { pcb: null, schematic: saved };
        answer = () => json(result({ kinds: ["erc"], summary: { byRule: [] } }));
        const view = render(page("new"));
        expect(await screen.findByRole("button", { name: /ERC/ })).toBeTruthy();
        expect(screen.queryByRole("button", { name: /Run/ })).toBeNull();
        view.unmount();
        forgetServerState(["project"]);

        documents = { pcb: null, schematic: null };
        const empty = render(page("new"));
        await waitFor(() => expect(empty.container.querySelector("[role=status]")).toBeNull());
        expect(empty.container.textContent).toBe("");
    });

    it("lists the violations by rule, and opens one on the board", async () => {
        const asked: string[] = [];
        answer = (url) => {
            asked.push(url.search);
            return json(result());
        };
        render(page("new"));
        fireEvent.click(await screen.findByRole("button", { name: /DRC/ }));
        const dialog = within(await screen.findByRole("dialog"));
        // Errors first, whatever their number; excluded violations wait to be asked for.
        const rules = () => dialog.getAllByRole("button", { expanded: false }).map((button) => button.textContent);
        expect(rules()).toEqual(["Unconnected items2 errors", "Courtyards overlap1 error", "Lib footprint mismatch198 warnings"]);
        expect(dialog.getByText("201 of 502 violations")).toBeTruthy();
        fireEvent.click(dialog.getByRole("button", { name: "Excluded 301" }));
        expect(dialog.getByText("502 of 502 violations")).toBeTruthy();
        expect(rules()).toEqual([
            "Unconnected items2 errors", "Courtyards overlap1 error", "Lib footprint mismatch198 warnings1 excluded",
            "Npth inside courtyard300 excluded",
        ]);
        expect(dialog.getByRole("button", { name: "Errors 3" }).className).toContain("bg-destructive");
        expect(dialog.getByRole("button", { name: "Warnings 198" }).className).toContain("bg-warning");
        fireEvent.click(dialog.getByRole("button", { name: "Warnings 198" }));
        fireEvent.click(dialog.getByRole("button", { name: "Excluded 301" }));
        expect(rules()).toEqual(["Unconnected items2 errors", "Courtyards overlap1 error"]);
        fireEvent.click(dialog.getByRole("button", { name: "Errors 3" }));
        expect(dialog.getByText("No violations match the filters")).toBeTruthy();
        fireEvent.click(dialog.getByRole("button", { name: "Errors 3" }));

        fireEvent.click(dialog.getByRole("button", { name: /Courtyards overlap/ }));
        fireEvent.click(await dialog.findByRole("link"));
        expect(asked.at(-1)).toContain("kind=drc&rule=courtyards_overlap&limit=500&severity=error");
        expect(Object.fromEntries(new URLSearchParams(search)))
            .toEqual({ branch: "main", section: "visualizers", tab: "pcb", check: "drc:0" });
        expect(screen.queryByRole("dialog")).toBeNull();

        fireEvent.click(screen.getByRole("button", { name: /DRC/ }));
        fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "ERC" }));
        expect(screen.getByRole("region", { name: "ERC" })).toBeTruthy();
    });
});

describe("the checks of the Visualizers", () => {
    const panel = (kind: CheckKind, selected: Violation | null, onShow = vi.fn()) => (
        <MemoryRouter initialEntries={["/project/p1?section=visualizers&tab=sch"]}>
            <ChecksPanel projectId="p1" commit="new" kind={kind} selected={selected} onShow={onShow} />
            <Search />
        </MemoryRouter>
    );

    it("lists the checks of the tab alone, and links each violation", async () => {
        answer = () => json(result());
        const shown = vi.fn();
        const view = render(panel("erc", null, shown));
        expect(await screen.findByRole("region", { name: "ERC" })).toBeTruthy();
        expect(screen.queryByRole("button", { name: "DRC" })).toBeNull();
        view.rerender(panel("drc", null, shown));
        expect(screen.queryByRole("region", { name: "ERC" })).toBeNull();
        const drc = within(screen.getByRole("region", { name: "DRC" }));
        fireEvent.click(drc.getByRole("button", { name: /Courtyards overlap/ }));
        fireEvent.click(await drc.findByRole("link"));
        expect(shown).toHaveBeenCalledExactlyOnceWith(violation());
        expect(new URLSearchParams(search).get("tab")).toBe("pcb");
        expect(new URLSearchParams(search).get("check")).toBe("drc:0");
        expect(drc.getByRole("link").getAttribute("aria-current")).toBeNull();
    });

    it("opens the list at the violation on screen, whatever the filters were", async () => {
        const scrolled = vi.fn();
        Element.prototype.scrollIntoView = scrolled;
        answer = () => json(result());
        const view = render(panel("drc", null));
        await screen.findByRole("region", { name: "DRC" });

        view.rerender(panel("drc", violation()));
        const current = await screen.findByRole("link", { current: true });
        expect(current.textContent).toContain("Footprint J3");
        expect(scrolled).toHaveBeenCalled();

        // Not among the first of its rule, and of a severity that was hidden.
        answer = () => json(result({ violations: [] }));
        view.rerender(panel("drc", violation({ id: "drc:9", rule: "npth_inside_courtyard", severity: "exclusion", description: "Hole" })));
        expect((await screen.findByRole("link", { current: true })).textContent).toContain("Hole");
        expect(screen.getByRole("button", { name: "Excluded 301" }).getAttribute("aria-pressed")).toBe("true");
    });

    it("runs them from the panel, when those of the tab have no report", async () => {
        answer = () => json(result({ kinds: ["erc"] }));
        const view = render(panel("erc", null));
        await screen.findByRole("region", { name: "ERC" });
        expect(screen.queryByRole("button", { name: /^Run/ })).toBeNull();
        view.rerender(panel("drc", null));
        expect(screen.getByRole("button", { name: "Run DRC" })).toBeTruthy();
        view.unmount();

        forgetServerState(["project"]);
        answer = NOT_RUN;
        render(panel("erc", null));
        fireEvent.click(await screen.findByRole("button", { name: "Run ERC and DRC" }));
        await waitFor(() => expect(started).toEqual([{ revision: "new" }]));
    });
});

const item = (over: object) => ({ description: "", uuid: null, x: null, y: null, ...over });

describe("where a violation is", () => {
    it("is the schematic for ERC, and the board for DRC", () => {
        expect([violationTab(violation({ kind: "erc" })), drawnOn(violation({ kind: "erc" }))]).toEqual(["sch", "sch"]);
        expect([violationTab(violation()), drawnOn(violation())]).toEqual(["pcb", "pcb"]);
    });

    it("is listed with the board, and marked in the schematic, for a component that the board lacks", () => {
        const missing = violation({ kind: "parity", references: ["R9"], items: [] });
        expect([violationTab(missing), drawnOn(missing)]).toEqual(["pcb", "sch"]);
    });

    it("has no link when the report does not say what it is on", () => {
        expect(violationView(violation({ kind: "erc", references: ["#PWR02"], items: [] }))).toBeNull();
        expect(violationView(violation({ references: [], items: [item({ x: 0, y: 0 })] }))).toBeNull();
        expect(violationView(violation({ kind: "erc", references: [], items: [item({ uuid: "u" })] }))).not.toBeNull();
    });
});

describe("showing a violation", () => {
    const element = (marked?: boolean) => ({
        ...(marked !== undefined && { showIssue: vi.fn(async () => marked) }),
        crossProbe: vi.fn(async () => null), focusBBox: vi.fn(async () => null), showPage: vi.fn(async () => undefined),
    });

    it("marks its items, without the positions that KiCad gives wrongly for ERC", async () => {
        const viewer = element(true);
        await showViolation(viewer, violation());
        expect(viewer.showIssue).toHaveBeenCalledWith({
            context: "PCB", severity: "error", page: undefined,
            items: [{ uuid: "u-j3", x: 150, y: 90 }, { uuid: "u-fl2", x: 148, y: 84 }],
        });
        await showViolation(viewer, violation({ kind: "erc", severity: "warning", sheet: "/Power/" }));
        expect(viewer.showIssue).toHaveBeenLastCalledWith({
            context: "SCH", severity: "warning", page: "/Power/", items: [{ uuid: "u-j3" }, { uuid: "u-fl2" }],
        });
        expect(viewer.crossProbe).not.toHaveBeenCalled();
    });

    it("frames its parts when the viewer cannot mark it", async () => {
        for (const viewer of [element(), element(false)]) {
            await showViolation(viewer, violation());
            expect(viewer.crossProbe.mock.calls).toEqual([["FL2"], ["J3"]]);
            expect(viewer.focusBBox).toHaveBeenCalledWith(143, 79, 12, 16);
        }
        const sheet = element(false);
        await showViolation(sheet, violation({ kind: "erc", sheet: "/Power/", references: ["R1", "#PWR02"] }));
        expect(sheet.showPage).toHaveBeenCalledWith("/Power/");
        expect(sheet.crossProbe.mock.calls).toEqual([["R1"]]);
    });
});

describe("the violation in the URL", () => {
    const setup = (enabled = true) => {
        const clear = vi.fn();
        const viewer = { element: { clearIssue: clear } };
        const viewers = { sch: viewer, pcb: viewer } as unknown as EcadViewerPair;
        const dispatch = vi.fn();
        const hook = renderHook(
            ({ rail }: { rail: ViewerRightRailTab | null }) => {
                const go = useNavigate();
                search = useLocation().search;
                return { go, ...useShownViolation({ enabled, projectId: "p1", commit: "new", rail, dispatch, viewers }) };
            },
            {
                initialProps: { rail: null as ViewerRightRailTab | null },
                wrapper: ({ children }) => <MemoryRouter initialEntries={["/?tab=pcb"]}>{children}</MemoryRouter>,
            },
        );
        return { clear, dispatch, hook };
    };

    it("shows nothing when the project has its checks off", () => {
        const { dispatch, hook } = setup(false);
        act(() => hook.result.current.go("/?tab=pcb&check=drc:0"));
        expect(dispatch).not.toHaveBeenCalled();
        expect(hook.result.current.loading).toBe(false);
        for (const checks of ["drc", null] as const) {
            const view = render(
                <VisualizerToolbar
                    activeTab="pcb" onTab={vi.fn()} commentMode={null} onToggleCommentMode={vi.fn()}
                    rail={null} onToggleRail={vi.fn()} commentCount={0} checks={checks}
                />,
            );
            expect(view.queryByRole("button", { name: "Checks" }) !== null).toBe(checks !== null);
            expect(view.getByRole("button", { name: "Comments" })).toBeTruthy();
            view.unmount();
        }
    });

    it("opens the checks, and leaves the URL and the design when they close", async () => {
        const asked: string[] = [];
        answer = (url) => {
            asked.push(url.search);
            return json(result());
        };
        const { clear, dispatch, hook } = setup();
        expect(hook.result.current.violation).toBeNull();
        act(() => hook.result.current.go("/?tab=pcb&check=drc:0"));
        expect(dispatch).toHaveBeenCalledWith({ type: "rail", tab: "checks" });
        await waitFor(() => expect(hook.result.current.violation?.id).toBe("drc:0"));
        expect(asked).toEqual(["?revision=new&id=drc%3A0&limit=1"]);

        hook.rerender({ rail: "checks" });
        expect(search).toContain("check=");
        clear.mockClear();
        hook.rerender({ rail: "comments" });
        expect(search).toBe("?tab=pcb");
        expect(hook.result.current.violation).toBeNull();
        expect(clear).toHaveBeenCalledTimes(2);
    });
});
