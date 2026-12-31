import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { stepOf, workflow } from "@/features/workflows/fixtures.test-support";
import type { Replaced } from "@/features/workflows/in-release";
import type { Workflow } from "@/features/workflows/types";
import { forgetServerState } from "@/lib/server-state";
import { chooseOption } from "@/test/select";

import { ReleaseStudioPanel } from "./ReleaseStudioPanel";
import type { BuildDetail } from "./types";

const SHA = "abcdef12abcdef12abcdef12abcdef12abcdef12";
const BUILD = {
    id: "build-1", candidate_id: "cand-1", status: "succeeded", attempt: 1, manifest_digest: "m", dossier_digest: "d",
    dossier_artifact_id: "a1", evidence_artifact_id: "a2", error_code: "", error_message: "", started_at: null, completed_at: null,
} as const;

vi.mock("./api", async (original) => ({
    ...await original<typeof import("./api")>(),
    listCandidates: vi.fn(async () => []),
    listVendorProfiles: vi.fn(async () => []),
    listDocumentSheets: vi.fn(async () => []),
    listProjectCommits: vi.fn(async () => [{ hash: "abcdef1", full_hash: SHA, author: "", email: "", date: "2026-08-11T00:00:00Z", message: "head" }]),
    saveSourceDefaults: vi.fn(async () => ({ defaults: {} })),
    tagExists: vi.fn(async () => false),
    getSource: vi.fn(),
    startBuild: vi.fn(async () => ({ job: { job_id: "job-1" } })),
    getBuild: vi.fn(),
    listBuildLogs: vi.fn(),
    fetchBuildLog: vi.fn(async () => "it broke"),
}));
vi.mock("@/features/workflows/api", () => ({ listWorkflows: vi.fn(), listVariants: vi.fn() }));
vi.mock("@/lib/jobs", () => ({
    cancelPrismJob: vi.fn(),
    watchPrismJob: vi.fn(() => new Promise(() => undefined)),
    throwIfJobFailed: vi.fn(),
    jobPipeline: vi.fn(),
}));

import * as api from "./api";
import { listVariants, listWorkflows } from "@/features/workflows/api";

const PANEL = workflow("panel", { origin: "project", settings: { options: { columns: 4 }, after_run: "commit", include_in_releases: true, hidden: false } }, {
    name: "Panel",
    options: { columns: { type: "number", label: "Columns", minimum: 1, maximum: 9, default: 2 } },
    steps: [stepOf("panel", { runs: "variant" }), stepOf("bom", { name: "Interactive BOM", optional: true })],
});
const DXF = workflow("dxf", { origin: "shared" }, { name: "DXF outline" });

function serve(workflows: Workflow[], variants = ["default", "Lite"]) {
    vi.mocked(listWorkflows).mockResolvedValue({ workflows, jobset: null, separate_steps: {}, can_create: true });
    vi.mocked(api.getSource).mockResolvedValue({
        source: {
            boards: ["b.kicad_pcb"], schematics: ["b.kicad_sch"], board: "b.kicad_pcb", schematic: "b.kicad_sch", project: "b.kicad_pro",
            variants, bom_presets: ["Attributes"], default_bom_preset: "Attributes", variant: variants[0],
        },
        ipc: { manufacturing: [], assembly: [] },
        forge: { kind: "github", name: "GitHub", host: "", owner_repo: "", token_configured: true, token_hint: "" },
    });
}

const Section = () => <output data-testid="section">{new URLSearchParams(useLocation().search).get("section")}</output>;

function show(search = "") {
    render(
        <MemoryRouter initialEntries={[`/${search}`]}>
            <Section />
            <ReleaseStudioPanel projectId="p1" canMutate userRole="designer" />
        </MemoryRouter>,
    );
}

const next = async () => {
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
};

async function openManufacturing() {
    show();
    await screen.findByRole("heading", { name: "Source" });
    await next();
    fireEvent.change(await screen.findByLabelText("Tag"), { target: { value: "v1" } });
    fireEvent.change(screen.getByLabelText("Document name"), { target: { value: "D" } });
    await next();
    await screen.findByRole("heading", { name: "Manufacturing and assembly" });
}

const section = async () => within(await screen.findByRole("form", { name: "Workflows" }));
const stage = (name: RegExp) => fireEvent.click(within(screen.getByRole("navigation", { name: /run stages/i })).getByRole("button", { name }));

async function asked() {
    fireEvent.click(screen.getByRole("button", { name: "Start build" }));
    await waitFor(() => expect(api.startBuild).toHaveBeenCalledOnce());
    return vi.mocked(api.startBuild).mock.calls[0][1].workflows;
}

beforeEach(() => {
    vi.stubGlobal("innerWidth", 1600);
    window.localStorage.clear();
    forgetServerState([]);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("Workflows in New release", () => {
    it("starts with what the project includes, and its options", async () => {
        serve([workflow("design"), PANEL, DXF, workflow("old", { origin: "project", settings: { ...DXF.settings, hidden: true } }, { name: "Old" })]);
        await openManufacturing();
        const list = await section();
        expect(list.getByLabelText("Panel")).toBeChecked();
        expect(list.getByLabelText("DXF outline")).not.toBeChecked();
        expect(list.queryByLabelText("Design Outputs")).toBeNull();
        expect(list.queryByLabelText("Old")).toBeNull();
        expect(list.getByLabelText("Columns")).toHaveValue(4);
        expect(list.getByLabelText("Default")).toBeChecked();
        expect(listVariants).not.toHaveBeenCalled();
        expect(await asked()).toEqual([{ workflow: "panel", options: { columns: 4 }, variants: [], turned_off: [], makes: [], more_files: true }]);
    });

    it("sends what was changed, also after another stage", async () => {
        serve([PANEL, DXF]);
        await openManufacturing();
        let list = await section();
        fireEvent.change(list.getByLabelText("Columns"), { target: { value: "5" } });
        fireEvent.click(list.getByLabelText("Interactive BOM"));
        fireEvent.click(list.getByLabelText("Lite"));
        fireEvent.click(list.getByLabelText("DXF outline"));
        stage(/Identity/);
        await screen.findByRole("heading", { name: "Release identity" });
        await next();
        list = await section();
        expect(list.getByLabelText("Columns")).toHaveValue(5);
        expect(await asked()).toEqual([
            { workflow: "panel", options: { columns: 5 }, variants: ["", "Lite"], turned_off: ["bom"], makes: [], more_files: true },
            { workflow: "dxf", options: {}, variants: [], turned_off: [], makes: [], more_files: true },
        ]);
    });

    it("keeps the release open and says why a build was refused", async () => {
        serve([PANEL]);
        vi.mocked(api.startBuild).mockRejectedValueOnce(new Error("Panel doesn't make the Gerbers, or that step is turned off"));
        await openManufacturing();
        await section();
        await asked();
        expect(await screen.findByText(/or that step is turned off/)).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "Manufacturing and assembly" })).toBeInTheDocument();
        expect((await section()).getByLabelText("Panel")).toBeChecked();
    });

    it("runs for the release's variant until another is chosen", async () => {
        serve([PANEL], ["Lite", "default"]);
        await openManufacturing();
        const list = await section();
        expect(list.getByLabelText("Lite")).toBeChecked();
        expect(list.getByLabelText("Default")).not.toBeChecked();
        fireEvent.click(list.getByLabelText("Lite"));
        expect(screen.getByRole("button", { name: "Start build" })).toBeDisabled();
        fireEvent.click(list.getByLabelText("Panel"));
        expect(screen.getByRole("button", { name: "Start build" })).toBeEnabled();
        expect(await asked()).toBeUndefined();
    });

    describe("who makes each file", () => {
        const making = (id: string, replaces: Replaced, fields = {}) =>
            stepOf(id, { name: id, keep: [{ files: "*", to: "", domain: "documentation", replaces, attach: false }], ...fields });
        const JOBSET = workflow("manufacturing", {}, {
            name: "Manufacturing Outputs", steps: [making("fab", "gerbers"), making("holes", "drill"), stepOf("odb")],
        });
        const included = { options: {}, after_run: "commit", include_in_releases: true, hidden: false } as const;

        it("is Prism, until someone else is chosen for one of them", async () => {
            serve([JOBSET]);
            await openManufacturing();
            const list = await section();
            for (const name of ["Gerbers", "Drill files"]) expect(list.getByRole("combobox", { name })).toHaveTextContent("Default");
            // Nothing makes these two, and what else the jobset writes is in a release already.
            expect(list.queryByRole("combobox", { name: "BOM" })).toBeNull();
            expect(list.queryByText("Additional files")).toBeNull();
            fireEvent.focus(list.getByRole("button", { name: "Who makes these files" }));
            expect(await screen.findByRole("tooltip")).toHaveTextContent("Manufacturing OutputsThe same files as on the Workflows page");
            await chooseOption("Drill files", "Manufacturing Outputs");
            expect(list.getByRole("combobox", { name: "Gerbers" })).toHaveTextContent("Default");
            expect(await asked()).toEqual([
                { workflow: "manufacturing", options: {}, variants: [], turned_off: [], makes: ["drill"], more_files: false },
            ]);
        });

        it("can be a workflow of the project, which may also add its other files", async () => {
            const fab = workflow("fab", { origin: "project", settings: included }, {
                name: "Fab", options: { grid: { type: "text", label: "Grid", default: "1" } },
                steps: [making("bom", "bom", { runs: "variant" }), stepOf("zip", { keep: [{ files: "*", to: "", domain: "documentation", replaces: "", attach: false }] })],
            });
            serve([JOBSET, fab]);
            await openManufacturing();
            const list = await section();
            expect(list.getByRole("combobox", { name: "BOM" })).toHaveTextContent("Fab");
            // Its columns are the workflow's own, so there is no preset to choose.
            const preset = screen.getByRole("combobox", { name: "BOM preset" });
            expect(preset).toBeDisabled();
            expect(preset).toHaveTextContent("Set by Fab");
            await chooseOption("BOM", "Default");
            expect(preset).toBeEnabled();
            expect(preset).toHaveTextContent("Attributes");
            await chooseOption("BOM", "Fab");
            expect(list.getByLabelText("Fab")).toBeChecked();
            expect(list.getByRole("group", { name: "Variants" })).toBeInTheDocument();
            // As a source alone, it runs for the variant of the release.
            fireEvent.click(list.getByLabelText("Fab"));
            expect(list.queryByRole("group", { name: "Variants" })).toBeNull();
            fireEvent.change(list.getByLabelText("Grid"), { target: { value: "2" } });
            expect(await asked()).toEqual([
                { workflow: "fab", options: { grid: "2" }, variants: [], turned_off: [], makes: ["bom"], more_files: false },
            ]);
        });

        it("isn't asked for a workflow that only checks something", async () => {
            serve([JOBSET, workflow("lint", { origin: "project" }, { name: "Lint", steps: [stepOf("lint", { keep: [] })] })]);
            await openManufacturing();
            const list = await section();
            fireEvent.click(list.getByLabelText("Lint"));
            expect(await asked()).toEqual([
                { workflow: "lint", options: {}, variants: [], turned_off: [], makes: [], more_files: true },
            ]);
        });

        it("goes back to Prism", async () => {
            serve([{ ...JOBSET, settings: included }]);
            await openManufacturing();
            await section();
            await chooseOption("Gerbers", "Default");
            await chooseOption("Drill files", "Default");
            expect(await asked()).toBeUndefined();
        });
    });

    it("doesn't start with an option out of range", async () => {
        serve([PANEL]);
        await openManufacturing();
        fireEvent.change((await section()).getByLabelText("Columns"), { target: { value: "12" } });
        fireEvent.click(screen.getByRole("button", { name: "Start build" }));
        expect(api.startBuild).not.toHaveBeenCalled();
    });

    it("isn't there for a project with only Prism's workflows", async () => {
        serve([workflow("design")]);
        await openManufacturing();
        expect(screen.queryByRole("form", { name: "Workflows" })).toBeNull();
        expect(await asked()).toBeUndefined();
    });

    it("says when the workflows can't be read", async () => {
        serve([PANEL]);
        vi.mocked(listWorkflows).mockRejectedValueOnce(new Error("Could not load the workflows"));
        await openManufacturing();
        const list = await section();
        expect(list.getByText("Could not load the workflows")).toBeInTheDocument();
        fireEvent.click(list.getByRole("button", { name: /retry/i }));
        expect(await list.findByLabelText("Panel")).toBeChecked();
    });

    it("opens the Workflows page", async () => {
        serve([PANEL]);
        await openManufacturing();
        fireEvent.click((await section()).getByRole("button", { name: "Open Workflows" }));
        expect(screen.getByTestId("section")).toHaveTextContent("workflows");
    });
});

describe("Workflows of a build", () => {
    const detail = (workflows?: BuildDetail["configuration"]) => ({
        build: { ...BUILD, warnings: ["DXF outline: Outline failed: exit code 1"] },
        configuration: { config_key: "release", title: "", board_rel: "", schematic_rel: "", default_variant: "", ...workflows },
        members: [], evidence: [{ kind: "drc", report_digest: "", counts: { error: 1 } }], fingerprints: {},
    }) as unknown as BuildDetail;

    beforeEach(() => {
        serve([]);
        vi.mocked(api.getBuild).mockResolvedValue(detail({
            workflows: { chosen: [{ definition: { name: "Panel" }, makes: ["gerbers", "drill"] }, { definition: { name: "DXF outline" } }] },
        } as BuildDetail["configuration"]));
        const step = (id: string, status: "done" | "failed", reason = "") => ({ id, name: id.endsWith("a") ? "Archive" : "Outline", status, reason });
        vi.mocked(api.listBuildLogs).mockResolvedValue({
            timings: [],
            steps: [{ step_id: "workflow-2-1-o", step_type: "workflow_step", returncode: 1, elapsed_ms: 10, skipped_reason: "", argv: [] }],
            workflows: [
                { name: "Panel", folder: "outputs/Panel", steps: [step("workflow-1-1-a", "done")], replaces: ["gerbers"], attached: ["outputs/Panel/zips/panel.zip"] },
                { name: "DXF outline", folder: "outputs/DXF outline", steps: [step("workflow-2-1-o", "failed", "exit code 1")], replaces: [], attached: [] },
            ],
        });
    });

    it("shows how they ended, and opens the log of a failed step", async () => {
        const scrolled = vi.fn();
        HTMLElement.prototype.scrollIntoView = scrolled;
        show("?build=build-1");
        await waitFor(() => expect(within(screen.getByRole("navigation", { name: /run stages/i })).getByRole("button", { name: /Outputs/ })).toBeEnabled());
        stage(/Outputs/);
        const checks = within(screen.getByRole("complementary", { name: "Release checks" }));
        expect(await checks.findByText("1 failed")).toBeInTheDocument();
        expect(checks.getByText("Done")).toBeInTheDocument();
        expect(checks.getAllByText(/^Made the/).map((line) => line.textContent)).toEqual(["Made the Gerbers"]);
        fireEvent.click(checks.getByRole("button", { name: "Outline" }));
        expect(await screen.findByText("DXF outline: Outline")).toBeInTheDocument();
        expect(await screen.findByText("it broke")).toBeInTheDocument();
        expect(scrolled).toHaveBeenCalledOnce();
        expect(api.listBuildLogs).toHaveBeenCalledWith("p1", "build-1", expect.anything());
    });

    it("lists the files that are published on their own too", async () => {
        show("?build=build-1");
        await waitFor(() => expect(within(screen.getByRole("navigation", { name: /run stages/i })).getByRole("button", { name: /Publish/ })).toBeEnabled());
        stage(/Publish/);
        expect(await screen.findByText("Attached files")).toBeInTheDocument();
        expect(screen.getByText("panel.zip")).toHaveAttribute("title", "outputs/Panel/zips/panel.zip");
    });

    it("counts a failed step beside the DRC errors when the checks are closed", async () => {
        vi.stubGlobal("innerWidth", 1100);
        show("?build=build-1");
        await waitFor(() => expect(within(screen.getByRole("navigation", { name: /run stages/i })).getByRole("button", { name: /Outputs/ })).toBeEnabled());
        stage(/Outputs/);
        expect(await screen.findByRole("button", { name: "Checks: 2" })).toBeInTheDocument();
    });

    it("keeps the workflow's name as it is among the warnings and the settings", async () => {
        show("?build=build-1");
        await waitFor(() => expect(within(screen.getByRole("navigation", { name: /run stages/i })).getByRole("button", { name: /Outputs/ })).toBeEnabled());
        stage(/Outputs/);
        const tab = screen.getByRole("tab", { name: /Evidence/ });
        fireEvent.mouseDown(tab);
        fireEvent.click(tab);
        expect(await screen.findByRole("region", { name: "DXF outline" })).toBeInTheDocument();
        stage(/Manufacturing/);
        expect(await screen.findByText("Panel (Gerbers and drill files), DXF outline")).toBeInTheDocument();
    });

    it("doesn't read the logs of a build without workflows", async () => {
        vi.mocked(api.getBuild).mockResolvedValue(detail());
        show("?build=build-1");
        await waitFor(() => expect(within(screen.getByRole("navigation", { name: /run stages/i })).getByRole("button", { name: /Outputs/ })).toBeEnabled());
        vi.mocked(api.listBuildLogs).mockClear();
        stage(/Outputs/);
        await screen.findByText("DRC");
        expect(api.listBuildLogs).not.toHaveBeenCalled();
    });
});
