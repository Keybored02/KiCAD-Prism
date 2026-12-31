import { useEffect, useState } from "react";
import { toast } from "sonner";

import type { Workflow } from "@/features/workflows/types";
import { ApiHttpError } from "@/lib/api";
import { toBase64 } from "@/lib/base64";

import { saveRecipe } from "./api";
import type { ReleaseRecipe, SavedRecipe } from "./types";
import { useRecipeWorkflows } from "./use-recipe-workflows";

/** Base64 adds a third, and the server takes 20 MB of it. */
const MAX_STACKUP_BYTES = 14_000_000;

/** The project's release as it is being edited. It starts again from every save. */
export function useRecipeEditor(projectId: string, saved: SavedRecipe, all: readonly Workflow[], onSaved: () => Promise<void>) {
    const [manufacturing, setManufacturing] = useState(saved.manufacturing);
    const [bomPreset, setBomPreset] = useState(saved.bom_preset);
    const [impedanceCsv, setImpedanceCsv] = useState(saved.impedance_csv);
    const [stackupName, setStackupName] = useState(saved.stackup_name);
    // Null while the PDF is the saved one, or there is none.
    const [stackupFile, setStackupFile] = useState<File | null>(null);
    const [problem, setProblem] = useState(saved.problem);
    const [outdated, setOutdated] = useState(false);
    const [busy, setBusy] = useState(false);
    const workflows = useRecipeWorkflows(all, saved.workflows);
    const recipe: ReleaseRecipe = {
        manufacturing, bom_preset: bomPreset, impedance_csv: impedanceCsv, stackup_name: stackupName, workflows: workflows.request,
    };
    const now = JSON.stringify(recipe);
    const [start] = useState(now);
    const changed = stackupFile !== null || now !== start;

    useEffect(() => {
        if (!changed) return;
        const ask = (event: BeforeUnloadEvent) => event.preventDefault();
        window.addEventListener("beforeunload", ask);
        return () => window.removeEventListener("beforeunload", ask);
    }, [changed]);

    const setStackup = (file: File | null) => {
        if (file && file.size > MAX_STACKUP_BYTES) {
            setProblem(`${file.name} is ${(file.size / 1_000_000).toFixed(1)} MB. The stackup PDF must be under ${MAX_STACKUP_BYTES / 1_000_000} MB.`);
            return;
        }
        setProblem("");
        setStackupFile(file);
        setStackupName(file?.name ?? "");
    };
    const save = async () => {
        setBusy(true);
        setProblem("");
        try {
            const pdf = stackupFile ? toBase64(new Uint8Array(await stackupFile.arrayBuffer())) : undefined;
            await saveRecipe(projectId, saved, recipe, pdf);
            toast.success("Release saved");
            await onSaved();
        } catch (error) {
            if (error instanceof ApiHttpError && error.status === 412) setOutdated(true);
            else setProblem(error instanceof Error ? error.message : "Could not save the release");
        } finally {
            setBusy(false);
        }
    };
    return {
        manufacturing, setManufacturing, bomPreset, setBomPreset, impedanceCsv, setImpedanceCsv, stackupName, setStackup,
        stackupSaved: stackupFile === null && stackupName !== "",
        workflows, problem, outdated, busy, changed, save,
        // Saving a release that a build would refuse drops what is gone.
        canSave: !busy && workflows.ready && (changed || saved.problem !== ""),
    };
}
