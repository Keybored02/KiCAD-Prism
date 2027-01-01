import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { stepOf, workflow } from "@/features/workflows/fixtures.test-support";
import type { Replaced } from "@/features/workflows/in-release";
import type { Workflow } from "@/features/workflows/types";
import { ApiHttpError } from "@/lib/api";
import { forgetServerState } from "@/lib/server-state";
import { chooseOption } from "@/test/select";

import { savedRecipe } from "./fixtures.test-support";
import { ReleaseEditor } from "./release-editor";
import type { SavedRecipe } from "./types";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/features/workflows/api", () => ({ listVariants: vi.fn(async () => ["Lite"]) }));
vi.mock("./api", async (original) => ({
    ...await original<typeof import("./api")>(), readRecipe: vi.fn(), readChoices: vi.fn(), saveRecipe: vi.fn(),
}));

import { readChoices, readRecipe, saveRecipe } from "./api";

const making = (id: string, replaces: Replaced, fields = {}) =>
    stepOf(id, { name: id, keep: [{ files: "*", to: "", domain: "documentation", replaces, attach: false }], ...fields });
const JOBSET = workflow("manufacturing", {}, { name: "Manufacturing Outputs", steps: [making("fab", "gerbers"), making("holes", "drill"), stepOf("odb")] });
const PANEL = workflow("panel", { origin: "project", settings: { options: { columns: 4 }, after_run: "commit", save_to: "", hidden: false } }, {
    name: "Panel",
    options: { columns: { type: "number", label: "Columns", minimum: 1, maximum: 9, default: 2 } },
    steps: [stepOf("panel", { runs: "variant" }), stepOf("bom", { name: "Interactive BOM", optional: true })],
});
const FAB = workflow("fab", { origin: "project" }, {
    name: "Fab",
    options: { grid: { type: "text", label: "Grid", default: "1" } },
    steps: [
        making("gerbers", "gerbers"), making("drill", "drill"), making("positions", "positions"), making("bom", "bom"),
        stepOf("zip", { keep: [{ files: "*", to: "", domain: "documentation", replaces: "", attach: false }] }),
    ],
});
const chosen = (id: string, fields = {}) => ({ workflow: id, options: {}, variants: [], turned_off: [], makes: [], more_files: true, ...fields });

const onClose = vi.fn();

async function show(workflows: Workflow[], recipe: Partial<SavedRecipe> = {}, readOnly = false) {
    vi.mocked(readRecipe).mockResolvedValue(savedRecipe(recipe));
    render(<ReleaseEditor projectId="p1" workflows={workflows} readOnly={readOnly} onClose={onClose} />);
    await screen.findByRole("region", { name: "Files" });
}

const saveButton = () => screen.getByRole("button", { name: "Save" });
const makers = () => ["Gerbers", "Drill files", "Positions", "BOM"].map((name) => screen.getByRole("combobox", { name }).textContent);

async function saved() {
    fireEvent.click(saveButton());
    await waitFor(() => expect(saveRecipe).toHaveBeenCalledOnce());
    return vi.mocked(saveRecipe).mock.calls[0][2];
}

beforeEach(() => {
    vi.mocked(readChoices).mockResolvedValue({
        ipc: { manufacturing: [], assembly: [] },
        profiles: [{ id: "jlcpcb", title: "JLCPCB", pack_filename: "", description: "", required_pack_artifacts: [] }],
        presets: { options: ["Costing", "Attributes"], organization: ["Costing"], standard: "Attributes" },
    });
    vi.mocked(saveRecipe).mockResolvedValue(savedRecipe());
});
afterEach(() => { vi.clearAllMocks(); forgetServerState(["project"]); });

describe("The release of a project", () => {
    it("saves what was changed, and starts again from it", async () => {
        await show([JOBSET]);
        expect(saveButton()).toBeDisabled();
        await chooseOption("Solder mask colour", "Matte Black");
        await chooseOption("BOM preset", "Costing (organization)");
        fireEvent.click(screen.getByRole("button", { name: "JLCPCB" }));
        vi.mocked(readRecipe).mockResolvedValue(savedRecipe({ version: 4, etag: "4", bom_preset: "Costing" }));
        const recipe = await saved();
        expect(recipe).toMatchObject({ bom_preset: "Costing", manufacturing: { solder_mask_colour: "Matte Black", vendors: [] }, workflows: [] });
        await waitFor(() => expect(saveButton()).toBeDisabled());
        expect(screen.getByRole("combobox", { name: "BOM preset" })).toHaveTextContent("Costing");
    });

    it("keeps the drill files and positions with the Gerbers they belong to", async () => {
        await show([JOBSET, FAB]);
        expect(makers()).toEqual(["Default", "Default", "Default", "Default"]);
        await chooseOption("Gerbers", "Fab");
        expect(makers()).toEqual(["Fab", "Fab", "Fab", "Default"]);
        // The jobset has no positions.
        await chooseOption("Gerbers", "Manufacturing Outputs");
        expect(makers()).toEqual(["Manufacturing Outputs", "Manufacturing Outputs", "Default", "Default"]);
        await chooseOption("Drill files", "Default");
        await chooseOption("Gerbers", "Fab");
        expect(makers()).toEqual(["Fab", "Default", "Default", "Default"]);
    });

    it("has the options of a workflow that makes files, and only those that differ are saved", async () => {
        await show([FAB]);
        await chooseOption("BOM", "Fab");
        const preset = screen.getByRole("combobox", { name: "BOM preset" });
        expect(preset).toBeDisabled();
        expect(preset).toHaveTextContent("Set by Fab");
        fireEvent.change(screen.getByLabelText("Grid"), { target: { value: "2" } });
        expect((await saved()).workflows).toEqual([chosen("fab", { options: { grid: "2" }, makes: ["bom"], more_files: false })]);
    });

    it("has the options of a workflow wherever it is used, and they are the same ones", async () => {
        await show([FAB]);
        const grids = () => screen.queryAllByLabelText("Grid").map((field) => field.closest("section")?.getAttribute("aria-label"));
        fireEvent.click(screen.getByLabelText("Fab"));
        expect(grids()).toEqual(["Additional files"]);
        await chooseOption("Gerbers", "Fab");
        expect(grids()).toEqual(["Files", "Additional files"]);
        expect(screen.getByRole("button", { name: "Fab options Gerbers, drill files and positions" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Options Same as under Files" })).toBeInTheDocument();
        fireEvent.change(screen.getAllByLabelText("Grid")[1], { target: { value: "2" } });
        expect(screen.getAllByLabelText("Grid")[0]).toHaveValue("2");
        await chooseOption("Gerbers", "Default");
        expect(grids()).toEqual(["Additional files"]);
        fireEvent.click(screen.getByLabelText("Fab"));
        expect(grids()).toEqual([]);
    });

    it("opens the options by hand, or when one of them is wrong", async () => {
        await show([PANEL]);
        fireEvent.click(screen.getByLabelText("Panel"));
        const options = screen.getByRole("button", { name: "Options" });
        expect(options).toHaveAttribute("aria-expanded", "false");
        fireEvent.click(options);
        expect(options).toHaveAttribute("aria-expanded", "true");
        fireEvent.change(screen.getByLabelText("Columns"), { target: { value: "12" } });
        fireEvent.click(options);
        expect(options).toHaveAttribute("aria-expanded", "false");
        fireEvent.click(saveButton());
        expect(options).toHaveAttribute("aria-expanded", "true");
        expect(saveRecipe).not.toHaveBeenCalled();
    });

    it("keeps the options open while no variant is chosen", async () => {
        await show([PANEL]);
        fireEvent.click(screen.getByLabelText("Panel"));
        fireEvent.click(screen.getByLabelText("Same variant as the release"));
        fireEvent.click(screen.getByLabelText("Default"));
        expect(screen.getByRole("button", { name: "Options" })).toHaveAttribute("aria-expanded", "true");
        expect(saveButton()).toBeDisabled();
    });

    it("lets a viewer open the options, and not change them", async () => {
        await show([PANEL], { workflows: [chosen("panel", { variants: ["Lite"] })] }, true);
        const options = screen.getByRole("button", { name: "Options" });
        fireEvent.click(options);
        expect(options).toHaveAttribute("aria-expanded", "true");
        expect(screen.getByLabelText("Columns")).toBeDisabled();
    });

    it("adds the files of other workflows, for the variant of the release or for others", async () => {
        await show([workflow("design"), PANEL, workflow("old", { origin: "project", settings: { ...PANEL.settings, hidden: true } }, { name: "Old" })]);
        const more = within(screen.getByRole("region", { name: "Additional files" }));
        expect(more.queryByLabelText("Design Outputs")).toBeNull();
        expect(more.queryByLabelText("Old")).toBeNull();
        fireEvent.click(more.getByLabelText("Panel"));
        expect(more.getByLabelText("Columns")).toHaveValue(4);
        fireEvent.click(more.getByLabelText("Interactive BOM"));
        expect(more.getByLabelText("Same variant as the release")).toBeChecked();
        expect(more.queryByRole("group", { name: "Variants" })).toBeNull();
        fireEvent.click(more.getByLabelText("Same variant as the release"));
        fireEvent.click(await more.findByLabelText("Lite"));
        fireEvent.click(more.getByLabelText("Default"));
        expect((await saved()).workflows).toEqual([chosen("panel", { variants: ["Lite"], turned_off: ["bom"] })]);
    });

    it("shows what was saved, a hidden workflow included", async () => {
        const hidden = { ...PANEL, settings: { ...PANEL.settings, hidden: true } };
        await show([hidden, FAB], { workflows: [chosen("panel", { options: { columns: 7 }, variants: ["Lite"] }), chosen("fab", { makes: ["gerbers"], more_files: false })] });
        expect(screen.getByLabelText("Panel")).toBeChecked();
        expect(screen.getByLabelText("Columns")).toHaveValue(7);
        expect(await screen.findByLabelText("Lite")).toBeChecked();
        expect(makers()).toEqual(["Fab", "Default", "Default", "Default"]);
        expect(saveButton()).toBeDisabled();
    });

    it("sends the stackup PDF only when it is a new one", async () => {
        await show([], { stackup_name: "old.pdf" });
        expect(screen.getByRole("link", { name: "old.pdf" })).toHaveAttribute("href", expect.stringContaining("/recipe/stackup"));
        const file = Object.assign(new File([], "new.pdf"), { arrayBuffer: async () => new TextEncoder().encode("%PDF-").buffer });
        fireEvent.change(document.getElementById("rs-stackup-pdf")!, { target: { files: [file] } });
        expect(screen.queryByRole("link", { name: "new.pdf" })).toBeNull();
        expect(await saved()).toMatchObject({ stackup_name: "new.pdf" });
        expect(vi.mocked(saveRecipe).mock.calls[0][3]).toBe(btoa("%PDF-"));
    });

    it("says what is wrong with it, and drops a removed workflow when saved", async () => {
        await show([], { problem: "A workflow is gone", workflows: [chosen("gone")] });
        expect(screen.getByText("A workflow is gone")).toBeInTheDocument();
        expect((await saved()).workflows).toEqual([]);
    });

    it("offers the newer version when someone else saved it", async () => {
        vi.mocked(saveRecipe).mockRejectedValue(new ApiHttpError(412, "stale"));
        await show([JOBSET]);
        await chooseOption("Via treatment", "Tented");
        fireEvent.click(saveButton());
        vi.mocked(readRecipe).mockResolvedValue(savedRecipe({ version: 4, etag: "4", bom_preset: "Costing" }));
        fireEvent.click(await screen.findByRole("button", { name: "Load the newer version" }));
        await waitFor(() => expect(screen.getByRole("combobox", { name: "BOM preset" })).toHaveTextContent("Costing"));
    });

    it("asks before it leaves changes behind", async () => {
        await show([JOBSET]);
        fireEvent.click(screen.getByRole("button", { name: "Back to workflows" }));
        expect(onClose).toHaveBeenCalledOnce();
        await chooseOption("Via treatment", "Tented");
        fireEvent.click(screen.getByRole("button", { name: "Back to workflows" }));
        fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it("can only be read by a viewer", async () => {
        await show([JOBSET], {}, true);
        expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
        expect(screen.getByRole("combobox", { name: "Via treatment" })).toBeDisabled();
    });
});
