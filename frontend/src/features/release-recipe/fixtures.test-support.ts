import type { SavedRecipe } from "./types";

export const savedRecipe = (fields: Partial<SavedRecipe> = {}): SavedRecipe => ({
    manufacturing: {
        manufacturing_ipc_class: "IPC-6012 Class 2", assembly_ipc_class: "IPC-A-610 Class 2",
        solder_mask_colour: "", silkscreen_colour: "", via_treatment: "", vendors: ["jlcpcb"],
    },
    bom_preset: "", impedance_csv: "", stackup_name: "", workflows: [],
    version: 3, updated_at: null, updated_by: "", problem: "", etag: '"release-recipe:p1:3"',
    ...fields,
});
