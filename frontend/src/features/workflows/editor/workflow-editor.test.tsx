import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiHttpError } from "@/lib/api";
import { forgetServerState } from "@/lib/server-state";
import { chooseOption } from "@/test/select";
import * as api from "../api";
import { DEFINITION, listOf, stepOf, workflow } from "../fixtures.test-support";
import type { Workflow, WorkflowDefinition, WorkflowList } from "../types";
import { newWorkflow } from "./draft";
import { WorkflowEditor } from "./workflow-editor";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("../api");
vi.mock("../workflow-run", () => ({ WorkflowRun: ({ jobId }: { jobId: string }) => <p>run {jobId}</p> }));
vi.mock("@/components/release-studio/api", () => ({
    downloadFile: vi.fn(), listProjectCommits: async () => [{ hash: "abc1234", full_hash: "abc1234f", message: "Rev 1.2" }],
}));

const PANEL = workflow("panel", { origin: "project" }, {
    name: "Panel",
    options: { frame: { type: "switch", label: "Frame", value: "--frame", default: false } },
    steps: [stepOf("panel", { name: "Panel" }), stepOf("zip", { name: "Zip", command: "zip {steps.panel}" })],
});
const onClose = vi.fn();
const onSaved = vi.fn(async () => {});

function open(edited: Workflow | null, definition: WorkflowDefinition = edited?.definition ?? DEFINITION, list: Partial<WorkflowList> = {}, canChoose = true) {
    const all = listOf(edited ? [edited] : [], list);
    render(
        <WorkflowEditor
            projectId="p1" list={all} editing={{ workflow: edited, definition, fresh: !edited }} canChoose={canChoose} onSaved={onSaved} onClose={onClose}
        />,
    );
}
const picked = (label: string) => screen.getByRole("combobox", { name: label });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const saved = () => vi.mocked(api.updateWorkflow).mock.lastCall?.[2];

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.updateWorkflow).mockImplementation(async (_, edited, definition) => ({ ...edited, definition, etag: '"next"' }));
    vi.mocked(api.createWorkflow).mockImplementation(async (_, definition) => workflow("new", { origin: "project" }, definition));
    vi.mocked(api.saveSettings).mockImplementation(async (_, edited, settings) => ({ ...edited, settings, settings_etag: '"next-s"' }));
    vi.mocked(api.tryWorkflow).mockResolvedValue("j1");
    vi.mocked(api.listVariants).mockResolvedValue([]);
});
afterEach(() => forgetServerState(["project"]));

describe("the workflow editor", () => {
    it("saves a new workflow, then the changes made to it", async () => {
        open(null, newWorkflow("Mine"));
        click("Save");
        // The step has no command yet, so it is shown with what is missing.
        expect(await screen.findByText("The step needs a command")).toBeInTheDocument();
        expect(api.createWorkflow).not.toHaveBeenCalled();
        type("Command", "echo hi");
        expect(screen.queryByText("The step needs a command")).toBeNull();
        click("Save");
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
        type("Command", "echo bye");
        click("Save");
        await waitFor(() => expect(saved()?.steps[0].command).toBe("echo bye"));
    });

    it("keeps what is typed while it is being saved", async () => {
        let finish = () => {};
        vi.mocked(api.updateWorkflow).mockImplementation((_, edited, definition) => new Promise((resolve) => {
            finish = () => resolve({ ...edited, definition, etag: '"next"' });
        }));
        open(PANEL);
        click("1 Panel");
        type("Command", "make one");
        click("Save");
        type("Command", "make two");
        finish();
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(screen.getByLabelText("Command")).toHaveValue("make two");
        await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    });

    it("adds, renames, moves and removes steps", async () => {
        open(PANEL);
        click("1 Panel");
        type("Name", "Fab panel");
        click("Add step");
        type("Command", "ls {steps.zip}");
        click("Move up");
        click("1 Fab panel");
        click("Save");
        await waitFor(() => expect(saved()).toBeDefined());
        expect(saved()?.steps.map(({ id, command }) => [id, command])).toEqual([
            ["fab-panel", "make panel"], ["step", "ls {steps.zip}"], ["zip", "zip {steps.fab-panel}"],
        ]);
        click("Remove step");
        expect(screen.queryByRole("button", { name: "1 Fab panel" })).toBeNull();
    });

    it("inserts a placeholder at the caret", async () => {
        open(PANEL);
        click("2 Zip");
        const command = screen.getByLabelText<HTMLTextAreaElement>("Command");
        command.setSelectionRange(4, 4);
        fireEvent.keyDown(screen.getByRole("button", { name: "Insert" }), { key: "Enter" });
        const offered = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
        expect(offered).toContain("Panel{steps.panel}");
        expect(offered).toContain("Frame{option.frame}");
        expect(offered).not.toContain("Zip{steps.zip}");
        fireEvent.click(screen.getByRole("menuitem", { name: /option.frame/ }));
        expect(command).toHaveValue("zip {option.frame}{steps.panel}");
        await waitFor(() => expect(command).toHaveFocus());
        expect(command.selectionStart).toBe(18);
    });

    it("shows what the server refused beside the field", async () => {
        vi.mocked(api.updateWorkflow).mockRejectedValue(
            new ApiHttpError(422, "Zip: {steps.x} isn't an earlier step", "invalid", { step: "zip", field: "command" }),
        );
        open(PANEL);
        click("1 Panel");
        type("Name", "Panels");
        click("Save");
        expect(await screen.findByText("Zip: {steps.x} isn't an earlier step")).toBeInTheDocument();
        expect(screen.getByLabelText("Command")).toHaveValue("zip {steps.panels}");
        expect(screen.getByLabelText("Command")).toBeInvalid();
    });

    it("keeps the changes when someone else saved, until theirs are loaded", async () => {
        vi.mocked(api.updateWorkflow).mockRejectedValue(new ApiHttpError(412, "Changed", "stale_version"));
        vi.mocked(api.listWorkflows).mockResolvedValue({
            ...listOf([{ ...PANEL, definition: { ...PANEL.definition, name: "Theirs" } }]),
        });
        open(PANEL);
        click("1 Panel");
        type("Command", "mine");
        click("Save");
        expect(await screen.findByText(/Someone saved a newer version/)).toBeInTheDocument();
        expect(screen.getByLabelText("Command")).toHaveValue("mine");
        click("Load the newer version");
        expect(await screen.findByRole("heading", { name: "Theirs" })).toBeInTheDocument();
        expect(screen.queryByText(/Someone saved a newer version/)).toBeNull();
    });

    it("asks before it drops changes", () => {
        open(PANEL);
        click("1 Panel");
        type("Command", "mine");
        click("Back to workflows");
        expect(onClose).not.toHaveBeenCalled();
        click("Discard");
        expect(onClose).toHaveBeenCalled();
    });

    it("writes an option under a key of its own", async () => {
        open(PANEL);
        click("Add option");
        const dialog = within(await screen.findByRole("dialog"));
        fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Frame" } });
        fireEvent.change(dialog.getByLabelText("Starts as"), { target: { value: "wide" } });
        fireEvent.click(dialog.getByRole("button", { name: "Add" }));
        fireEvent.click(screen.getAllByRole("button", { name: "Remove Frame" })[0]);
        click("Save");
        await waitFor(() => expect(saved()?.options).toEqual({ "frame-2": { type: "text", label: "Frame", default: "wide" } }));
    });

    it("replaces a file with the one of the same name", async () => {
        vi.mocked(api.uploadFile).mockResolvedValue({ name: "a.json", sha256: "new" });
        open(PANEL, { ...PANEL.definition, files: [{ name: "a.json", sha256: "old" }, { name: "b.json", sha256: "b" }] });
        fireEvent.change(screen.getByLabelText("Files for the workflow"), { target: { files: [new File(["x"], "a.json")] } });
        await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
        click("Save");
        await waitFor(() => expect(saved()?.files).toEqual([{ name: "b.json", sha256: "b" }, { name: "a.json", sha256: "new" }]));
    });

    it("tries what is in the editor, without saving it", async () => {
        open(PANEL);
        click("1 Panel");
        type("Command", "mine");
        fireEvent.click(within(screen.getByRole("form", { name: "Try" })).getByLabelText("Frame"));
        fireEvent.click(screen.getByLabelText("Run twice and compare the files"));
        click("Try workflow");
        expect(await screen.findByText("run j1")).toBeInTheDocument();
        expect(vi.mocked(api.tryWorkflow).mock.lastCall?.[1]).toMatchObject({
            commit: "HEAD", until: "", twice: true, options: { frame: true }, variants: [], turned_off: [],
            definition: { steps: [{ command: "mine" }, {}] },
        });
        expect(api.updateWorkflow).not.toHaveBeenCalled();
    });

    it("replaces the jobset of one of Prism's with separate steps", () => {
        const design = workflow("design", {}, { steps: [stepOf("jobset", { command: "kicad-cli jobset run -f {jobset} --output d1 {project}" })] });
        open(design, design.definition, {
            jobset: { file: "a.kicad_jobset", destinations: [{ id: "d1", name: "Docs", files: "**", sources: [] }] },
            separate_steps: { design: { ...DEFINITION, steps: [stepOf("bom", { name: "BOM" }), stepOf("pdf", { name: "PDF" })] } },
        });
        click("1 jobset");
        expect(screen.getByLabelText("Jobset destination")).toHaveTextContent("Docs");
        click("Use separate steps");
        expect(screen.getByRole("button", { name: "2 PDF" })).toBeInTheDocument();
        expect(screen.queryByLabelText("Jobset destination")).toBeNull();
    });

    it("only shows a shared workflow, and opens a copy to change", async () => {
        open(workflow("ours", { origin: "shared", shared: true, can_edit: false }, PANEL.definition), PANEL.definition, {}, false);
        expect(picked("After a run")).toBeDisabled();
        click("1 Panel");
        expect(screen.getByLabelText("Command")).toBeDisabled();
        expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Add step" })).toBeNull();
        click("Duplicate");
        expect(screen.queryByRole("combobox", { name: "Start from" })).toBeNull();
        expect(await screen.findByRole("heading", { name: "Panel copy" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    });

    it("lets a project choose how it uses a workflow it can't change", async () => {
        open(workflow("ours", { origin: "shared", shared: true, can_edit: false }, PANEL.definition));
        expect(screen.getByLabelText("Name")).toBeDisabled();
        expect(picked("After a run")).toHaveTextContent("Commit to Design-Outputs");
        await chooseOption("After a run", "Commit to assets/renders");
        fireEvent.click(within(screen.getByRole("group", { name: "In this project" })).getByLabelText("Frame"));
        fireEvent.click(screen.getByLabelText("Include in new releases"));
        click("Save");
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(api.updateWorkflow).not.toHaveBeenCalled();
        expect(vi.mocked(api.saveSettings).mock.lastCall?.[2]).toEqual({
            options: { frame: true }, after_run: "commit", save_to: "renders", include_in_releases: true, hidden: false,
        });
        expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
        await chooseOption("After a run", "Commit to Design-Outputs");
        await chooseOption("After a run", "Keep for download");
        click("Save");
        await waitFor(() => expect(vi.mocked(api.saveSettings).mock.lastCall?.[2]).toMatchObject({ after_run: "download", save_to: "" }));
    });

    it("writes the folder and the icon in the project's own workflow", async () => {
        open(PANEL);
        expect(within(screen.getByRole("group", { name: "In this project" })).queryByLabelText("Frame")).toBeNull();
        await chooseOption("After a run", "Commit to Manufacturing-Outputs");
        click("Icon: Fab package");
        click("Panel");
        expect(screen.getByRole("button", { name: "Icon: Panel" })).toBeInTheDocument();
        click("Save");
        await waitFor(() => expect(saved()).toMatchObject({ save_to: "manufacturing", icon: "grid-2x2" }));
        expect(api.saveSettings).not.toHaveBeenCalled();
    });

    it("starts a new workflow from another one, until it has steps of its own", async () => {
        vi.mocked(api.uploadFile).mockImplementation(async (_, { name }) => ({ name, sha256: name }));
        open(null, newWorkflow("New workflow"), { commands: ["kikit"] });
        expect(picked("Start from")).toHaveTextContent("Empty");
        fireEvent.keyDown(picked("Start from"), { key: "Enter" });
        expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Empty", "Archive for the fab", "KiKit panel"]);
        fireEvent.click(screen.getByRole("option", { name: "KiKit panel" }));
        expect(await screen.findByRole("heading", { name: "KiKit panel" })).toBeInTheDocument();
        expect(vi.mocked(api.uploadFile).mock.calls.map(([, file]) => file.name)).toEqual(["vcuts.json", "mouse-bites.json", "panel_drc.py"]);
        expect(screen.getByText("panel_drc.py")).toBeInTheDocument();
        type("Name", "Mine");
        await chooseOption("Start from", "Archive for the fab");
        expect(await screen.findByRole("button", { name: "1 Archive" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "Mine" })).toBeInTheDocument();
        click("Add step");
        click("Details");
        expect(screen.queryByRole("combobox", { name: "Start from" })).toBeNull();
    });

    it("marks a file that Prism doesn't have, until another takes its place", async () => {
        vi.mocked(api.uploadFile).mockResolvedValue({ name: "other.json", sha256: "new" });
        const files = [{ name: "a.json", sha256: "" }, { name: "b.json", sha256: "b" }];
        open({ ...PANEL, missing_files: ["a.json"], definition: { ...PANEL.definition, files } });
        expect(screen.getByText("Missing")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Download a.json" })).toBeNull();
        click("Upload a.json");
        fireEvent.change(screen.getByLabelText("Files for the workflow"), { target: { files: [new File(["x"], "other.json")] } });
        await waitFor(() => expect(screen.queryByText("Missing")).toBeNull());
        click("Save");
        await waitFor(() => expect(saved()?.files).toContainEqual({ name: "a.json", sha256: "new" }));
    });

    it("tells an administrator who else uses a shared one", () => {
        open(workflow("ours", { origin: "shared", shared: true, projects_using: 3 }, PANEL.definition));
        expect(screen.getByText("Changes reach every project. 3 have options of their own for it.")).toBeInTheDocument();
    });

    it("opens an older version without saving it", async () => {
        vi.mocked(api.listVersions).mockResolvedValue([
            { version: 2, created_at: "2026-12-29T10:00:00Z", created_by: "a@example.org", default: false },
            { version: 1, created_at: "2026-12-28T10:00:00Z", created_by: "b@example.org", default: false },
        ]);
        vi.mocked(api.readVersion).mockImplementation(async (_, __, version) => (
            version === 2 ? PANEL.definition : { ...PANEL.definition, name: "First" }
        ));
        open({ ...PANEL, version: 2 });
        click("Versions");
        expect(await screen.findByText("Same as in the editor")).toBeInTheDocument();
        fireEvent.click(await screen.findByRole("button", { name: /b@example.org/ }));
        expect(await screen.findByText("First")).toBeInTheDocument();
        click("Open version 1 in the editor");
        expect(await screen.findByRole("heading", { name: "First" })).toBeInTheDocument();
        expect(api.updateWorkflow).not.toHaveBeenCalled();
        expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    });
});
