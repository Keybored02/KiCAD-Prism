import { releaseFiles } from "@/features/workflows/in-release";
import type { Workflow } from "@/features/workflows/types";

import type { ReleaseRecipe } from "./types";

export const impedanceText = (csv: string) => (csv ? `CSV loaded (${csv.trimEnd().split("\n").length} lines)` : "");

/** "Panel (Gerbers and drill files)", as a release's own settings say it later. */
export const workflowText = (name: string, makes: readonly string[]) => (makes.length > 0 ? `${name} (${releaseFiles(makes)})` : name);

/** What a release will have, in rows of label and value. */
export function recipeRows(recipe: ReleaseRecipe, preset: string, workflows: readonly Workflow[]): [string, string][] {
    const { manufacturing } = recipe;
    const nameOf = (id: string) => workflows.find((workflow) => workflow.id === id)?.definition.name ?? "Removed workflow";
    const rows: [string, string][] = [
        ["Manufacturing IPC class", manufacturing.manufacturing_ipc_class],
        ["Assembly IPC class", manufacturing.assembly_ipc_class],
        ["Solder mask colour", manufacturing.solder_mask_colour],
        ["Silkscreen colour", manufacturing.silkscreen_colour],
        ["Via treatment", manufacturing.via_treatment],
        ["Vendors", manufacturing.vendors.join(", ")],
        ["BOM preset", recipe.workflows.some(({ makes }) => makes.includes("bom")) ? "" : preset],
        ["Workflows", recipe.workflows.map(({ workflow, makes }) => workflowText(nameOf(workflow), makes)).join(", ")],
        ["Layer stackup PDF", recipe.stackup_name],
        ["Controlled impedance CSV", impedanceText(recipe.impedance_csv)],
    ];
    return rows.map(([label, value]) => [label, value || "—"]);
}
