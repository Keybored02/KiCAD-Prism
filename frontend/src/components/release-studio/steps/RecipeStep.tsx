import { useSearchParams } from "react-router-dom";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { readRecipe, recipeKey } from "@/features/release-recipe/api";
import { RELEASE_PARAM } from "@/features/release-recipe/release";
import { recipeRows } from "@/features/release-recipe/summary";
import { listWorkflows } from "@/features/workflows/api";
import { useServerState } from "@/lib/server-state";

import { SnapshotDetails } from "../RunSnapshot";
import type { ReleaseSource } from "../types";

/** What the release will be made of. It is chosen on the Workflows page, once for every release. */
export function RecipeStep({ projectId, source, canMutate, disabled, onBuild }: {
    projectId: string;
    source: ReleaseSource | null;
    canMutate: boolean;
    disabled: boolean;
    /** Build with this version of what is shown. */
    onBuild: (version: number) => void;
}) {
    const [searchParams, setSearchParams] = useSearchParams();
    const recipe = useServerState(recipeKey(projectId), (signal) => readRecipe(projectId, signal));
    const list = useServerState(["project", projectId, "workflows"], (signal) => listWorkflows(projectId, signal));
    const error = recipe.error ?? list.error;
    if (error) return <LoadError error={error.message} onRetry={() => { void recipe.refresh(); void list.refresh(); }} />;
    if (!recipe.data || !list.data) return <LoadingState label="Loading the release" />;
    const { bom_preset: preset, problem, version, workflows } = recipe.data;
    const madeElsewhere = workflows.some(({ makes }) => makes.includes("bom"));
    const missing = source && preset && !madeElsewhere && !source.bom_presets.includes(preset)
        ? `This commit has no BOM preset named ${preset}` : "";
    const stopped = problem || missing;
    const edit = () => {
        const next = new URLSearchParams(searchParams);
        next.set("section", "workflows");
        next.set("workflow", RELEASE_PARAM);
        setSearchParams(next);
    };
    return (
        <div className="space-y-4">
            <SnapshotDetails
                title="Manufacturing and assembly"
                rows={recipeRows(recipe.data, preset || source?.default_bom_preset || "", list.data.workflows)}
                action={<Button size="sm" variant="outline" onClick={edit}>{canMutate ? "Edit in Workflows" : "Open in Workflows"}</Button>}
            />
            {stopped && <Alert variant="destructive"><AlertDescription>{stopped}</AlertDescription></Alert>}
            {canMutate && <Button disabled={disabled || Boolean(stopped)} onClick={() => onBuild(version)}>Start build</Button>}
        </div>
    );
}
