import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { savedRecipe } from "@/features/release-recipe/fixtures.test-support";
import { listOf, stepOf, workflow } from "@/features/workflows/fixtures.test-support";
import type { Replaced } from "@/features/workflows/in-release";
import type { Workflow } from "@/features/workflows/types";
import { forgetServerState } from "@/lib/server-state";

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
vi.mock("@/features/workflows/api", () => ({ listWorkflows: vi.fn() }));
vi.mock("@/features/release-recipe/api", async (original) => ({
    ...await original<typeof import("@/features/release-recipe/api")>(),
    readRecipe: vi.fn(),
}));
vi.mock("@/lib/jobs", () => ({
    cancelPrismJob: vi.fn(),
    watchPrismJob: vi.fn(() => new Promise(() => undefined)),
    throwIfJobFailed: vi.fn(),
    jobPipeline: vi.fn(),
}));

import * as api from "./api";
import { readRecipe } from "@/features/release-recipe/api";
import { listWorkflows } from "@/features/workflows/api";

const PANEL = workflow("panel", { origin: "project", settings: { options: { columns: 4 }, after_run: "commit", save_to: "", hidden: false } }, {
    name: "Panel",
    options: { columns: { type: "number", label: "Columns", minimum: 1, maximum: 9, default: 2 } },
    steps: [stepOf("panel", { runs: "variant" }), stepOf("bom", { name: "Interactive BOM", optional: true })],
});

function serve(workflows: Workflow[]) {
    vi.mocked(listWorkflows).mockResolvedValue(listOf(workflows));
    vi.mocked(readRecipe).mockResolvedValue(savedRecipe());
    vi.mocked(api.getSource).mockResolvedValue({
        source: {
            boards: ["b.kicad_pcb"], schematics: ["b.kicad_sch"], board: "b.kicad_pcb", schematic: "b.kicad_sch", project: "b.kicad_pro",
            variants: ["default", "Lite"], bom_presets: ["Attributes"], default_bom_preset: "Attributes", variant: "default",
        },
        ipc: { manufacturing: [], assembly: [] },
        forge: { kind: "github", name: "GitHub", host: "", owner_repo: "", token_configured: true, token_hint: "" },
    });
}

function Section() {
    const search = new URLSearchParams(useLocation().search);
    return <output data-testid="section">{`${search.get("section")} ${search.get("workflow")}`}</output>;
}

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

const stage = (name: RegExp) => fireEvent.click(within(screen.getByRole("navigation", { name: /run stages/i })).getByRole("button", { name }));

beforeEach(() => {
    vi.stubGlobal("innerWidth", 1600);
    window.localStorage.clear();
    forgetServerState([]);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("What a new release is made of", () => {
    const FAB = [{ workflow: "panel", options: { columns: 5 }, variants: [], turned_off: [], makes: ["gerbers", "drill"] as Replaced[], more_files: true }];

    it("is shown, and built with its version", async () => {
        serve([PANEL]);
        vi.mocked(readRecipe).mockResolvedValue(savedRecipe({ bom_preset: "Attributes", workflows: FAB, stackup_name: "stack.pdf" }));
        await openManufacturing();
        for (const text of ["Attributes", "Panel (Gerbers, drill files and additional files)", "stack.pdf", "jlcpcb"]) expect(await screen.findByText(text)).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Start build" }));
        await waitFor(() => expect(api.startBuild).toHaveBeenCalledWith("p1", expect.objectContaining({ recipe: 3, bom_preset: "Attributes" })));
    });

    it("is edited on the Workflows page, and the release waits", async () => {
        serve([PANEL]);
        await openManufacturing();
        fireEvent.click(await screen.findByRole("button", { name: "Edit in Workflows" }));
        expect(screen.getByTestId("section")).toHaveTextContent("workflows release");
        stage(/Identity/);
        expect(await screen.findByLabelText("Tag")).toHaveValue("v1");
    });

    it.each([
        ["a workflow is gone", { problem: "A workflow of the release is not in this project any more" }, /not in this project any more/],
        ["the commit doesn't have its BOM preset", { bom_preset: "Costing" }, "This commit has no BOM preset named Costing"],
    ])("isn't built when %s", async (_name, fields, message) => {
        serve([]);
        vi.mocked(readRecipe).mockResolvedValue(savedRecipe(fields));
        await openManufacturing();
        expect(await screen.findByText(message)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Start build" })).toBeDisabled();
    });

    it("is read again after a build was refused, with the release still open", async () => {
        serve([PANEL]);
        vi.mocked(api.startBuild).mockRejectedValueOnce(new Error("Someone changed the release meanwhile"));
        await openManufacturing();
        const button = await screen.findByRole("button", { name: "Start build" });
        vi.mocked(readRecipe).mockResolvedValue(savedRecipe({ version: 4 }));
        fireEvent.click(button);
        expect(await screen.findByText("Someone changed the release meanwhile")).toBeInTheDocument();
        await waitFor(() => expect(readRecipe).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.getByRole("button", { name: "Start build" })).toBeEnabled());
        fireEvent.click(screen.getByRole("button", { name: "Start build" }));
        await waitFor(() => expect(api.startBuild).toHaveBeenLastCalledWith("p1", expect.objectContaining({ recipe: 4 })));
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
