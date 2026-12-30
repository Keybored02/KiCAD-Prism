import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { forgetServerState } from "@/lib/server-state";

import { CheckSettings, type CheckSettingsProps } from "./check-settings";

const NO_CLASS = { track_width: null, via_diameter: null, via_drill: null, diff_pair_width: null, diff_pair_gap: null };
const rules = (over: object = {}, custom: object = {}) => ({
    commit: "new",
    erc: {
        file: "hw/board.kicad_pro",
        severities: { four_way_junction: "ignore", pin_not_connected: "error" },
        pinConflicts: [{ pins: ["Output", "Power output"], severity: "error" }],
    },
    drc: {
        file: "hw/board.kicad_pro",
        severities: { clearance: "error" },
        constraints: { allow_microvias: false, min_clearance: 0.09999999999999999, min_resolved_spokes: 2 },
        netClasses: [{ name: "Default", clearance: 0.127, ...NO_CLASS }],
        customFile: "hw/board.kicad_dru",
        customRules: "(version 1)\n(rule HV)",
        ...custom,
    },
    ...over,
});

let answer: (url: string, init?: RequestInit) => Response;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
    answer = () => json(rules());
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => answer(String(url), init)));
});
afterEach(() => {
    cleanup();
    forgetServerState(["project"]);
    vi.unstubAllGlobals();
});

const show = (over: Partial<CheckSettingsProps> = {}) => {
    const onEnabledChange = vi.fn();
    render(<CheckSettings projectId="p1" commit="new" enabled isAdmin onEnabledChange={onEnabledChange} {...over} />);
    return onEnabledChange;
};
const open = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));

describe("the rules of the project", () => {
    it("shows what the files say, the strictest first", async () => {
        show();
        expect(await screen.findByText(/Rules in board\.kicad_pro\./)).toBeTruthy();
        open(/ERC severities/);
        expect(within(screen.getByRole("list")).getAllByRole("listitem").map((row) => row.textContent))
            .toEqual(["Pin not connectederror", "Four way junctionignore"]);
        open(/ERC severities/);
        open(/ERC pin conflicts/);
        expect(screen.getByText("Output and Power output")).toBeTruthy();
        open(/DRC constraints/);
        expect(screen.getAllByRole("definition").map((value) => value.textContent)).toEqual(["No", "0.1 mm", "2"]);
        open(/Net classes/);
        expect(within(screen.getByRole("table")).getAllByRole("cell").slice(0, 3).map((cell) => cell.textContent))
            .toEqual(["Default", "0.127", ""]);
        open(/Custom rules, board\.kicad_dru/);
        expect(screen.getByText(/\(rule HV\)/)).toBeTruthy();
        expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("leaves out what the files do not have", async () => {
        answer = () => json(rules({}, { customFile: null, customRules: null, netClasses: [] }));
        show();
        await screen.findByText(/Rules in/);
        expect(screen.queryByRole("button", { name: /Custom rules|Net classes/ })).toBeNull();
    });

    it("says when the revision has no project file, or the rules cannot be read", async () => {
        const none = { file: null, severities: {}, pinConflicts: [], constraints: {}, netClasses: [], customFile: null, customRules: null };
        answer = () => json(rules({ erc: none, drc: none }));
        show();
        expect(await screen.findByText("This revision has no KiCad project file")).toBeTruthy();
        cleanup();
        forgetServerState(["project"]);
        answer = () => json({ detail: "no" }, 400);
        show();
        expect(await screen.findByText("Rules unavailable")).toBeTruthy();
    });
});

describe("the switch of the project", () => {
    const toggle = () => screen.getByRole("switch", { name: "ERC and DRC" }) as HTMLButtonElement;

    it("saves for an admin, then tells the page", async () => {
        const saved: unknown[] = [];
        answer = (url, init) => {
            if (init?.method !== "PUT") return json(rules());
            saved.push([url, JSON.parse(String(init.body))]);
            return json({ enabled: false });
        };
        const changed = show();
        fireEvent.click(toggle());
        await waitFor(() => expect(changed).toHaveBeenCalledWith(false));
        expect(saved).toEqual([["/api/projects/p1/design/checks/settings", { enabled: false }]]);
    });

    it("stays as it was when saving fails", async () => {
        answer = (_, init) => (init?.method === "PUT" ? json({ detail: "no" }, 500) : json(rules()));
        const changed = show();
        fireEvent.click(toggle());
        await waitFor(() => expect(toggle().disabled).toBe(false));
        expect(changed).not.toHaveBeenCalled();
        expect(toggle().getAttribute("aria-checked")).toBe("true");
    });

    it("is for admins only", () => {
        show({ isAdmin: false, enabled: false });
        expect(toggle().disabled).toBe(true);
        expect(toggle().getAttribute("aria-checked")).toBe("false");
    });
});
