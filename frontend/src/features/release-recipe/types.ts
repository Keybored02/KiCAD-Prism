import type { CandidateWorkflow, ReleaseManufacturing } from "@/components/release-studio/types";

/** What a project's releases are made of, saved on the Workflows page. */
export interface ReleaseRecipe {
    manufacturing: ReleaseManufacturing;
    /** Empty for the default of the revision. */
    bom_preset: string;
    impedance_csv: string;
    /** The file name of the layer stackup PDF, or empty. */
    stackup_name: string;
    workflows: CandidateWorkflow[];
}

export interface SavedRecipe extends ReleaseRecipe {
    /** 0 until someone saves it. */
    version: number;
    updated_at: string | null;
    updated_by: string;
    /** Why a build would refuse it now. */
    problem: string;
    etag: string;
}
