import { getSource, listProjectCommits, listVendorProfiles } from "@/components/release-studio/api";
import type { ManufacturingChoices, VendorProfile } from "@/components/release-studio/types";
import { fetchJson } from "@/lib/api";

import type { ReleaseRecipe, SavedRecipe } from "./types";

const recipe = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/release-studio/recipe`;

export const recipeKey = (projectId: string) => ["project", projectId, "release-recipe"] as const;

export const readRecipe = (projectId: string, signal?: AbortSignal) =>
    fetchJson<SavedRecipe>(recipe(projectId), { signal }, "Could not load the release");

/** Without `stackupPdf` the saved PDF stays, as long as `stackup_name` isn't empty. */
export const saveRecipe = (projectId: string, saved: SavedRecipe, next: ReleaseRecipe, stackupPdf?: string) =>
    fetchJson<SavedRecipe>(
        recipe(projectId),
        { method: "PUT", headers: { "If-Match": saved.etag }, body: JSON.stringify({ ...next, stackup_pdf_b64: stackupPdf }) },
        "Could not save the release",
    );

export const stackupUrl = (projectId: string) => `${recipe(projectId)}/stackup`;

/** What the menus offer. The BOM presets are the ones of the newest commit. */
export interface RecipeChoices {
    ipc: ManufacturingChoices;
    profiles: VendorProfile[];
    presets: { options: string[]; organization: string[]; standard: string };
}

export async function readChoices(projectId: string): Promise<RecipeChoices> {
    const [commits, profiles] = await Promise.all([listProjectCommits(projectId), listVendorProfiles(projectId)]);
    if (commits.length === 0) return { ipc: { manufacturing: [], assembly: [] }, profiles, presets: { options: [], organization: [], standard: "" } };
    const { source, ipc } = await getSource(projectId, commits[0].full_hash);
    return {
        ipc, profiles,
        presets: { options: source.bom_presets, organization: source.organization_bom_presets ?? [], standard: source.default_bom_preset },
    };
}
