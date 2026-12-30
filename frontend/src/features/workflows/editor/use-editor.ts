import { useEffect, useState } from "react";
import { toast } from "sonner";

import { ApiHttpError } from "@/lib/api";

import * as api from "../api";
import type { Workflow, WorkflowDefinition, WorkflowFile, WorkflowTrial } from "../types";
import { missing, sameDefinition, withFile, type Problem } from "./draft";

/** What the editor opens with. A workflow that isn't saved yet has only its definition. */
export interface Editing {
    workflow: Workflow | null;
    definition: WorkflowDefinition;
}

const text = (value: unknown) => (typeof value === "string" ? value : undefined);

function problemOf(error: unknown): Problem {
    const { step, field, option } = error instanceof ApiHttpError ? error.payload : {};
    return {
        message: error instanceof Error ? error.message : "Could not save the workflow",
        step: text(step), field: text(field), option: text(option),
    };
}

/** The workflow in the editor: what was saved, what was changed since, and what the server said of it. */
export function useEditor(projectId: string, editing: Editing, onSaved: () => Promise<void>) {
    const [saved, setSaved] = useState(editing);
    const [draft, setDraft] = useState(editing.definition);
    // The step in the form, or null for the workflow's name and folder.
    const [selected, setSelected] = useState<number | null>(editing.workflow ? 0 : null);
    const [problem, setProblem] = useState<Problem | null>(null);
    const [outdated, setOutdated] = useState(false);
    const [busy, setBusy] = useState(false);
    const changed = !sameDefinition(draft, saved.definition);

    useEffect(() => {
        if (!changed) return;
        const ask = (event: BeforeUnloadEvent) => event.preventDefault();
        window.addEventListener("beforeunload", ask);
        return () => window.removeEventListener("beforeunload", ask);
    }, [changed]);

    const change = (next: WorkflowDefinition, step: number | null = selected) => {
        setDraft(next);
        setSelected(step);
        setProblem(null);
    };
    /** Uploads end after other edits, so this one starts from the draft of that moment. */
    const addFile = (file: WorkflowFile) => {
        setDraft((current) => withFile(current, file));
        setProblem(null);
    };
    const open = (next: Editing) => {
        setSaved(next);
        setOutdated(false);
        change(next.definition, next.workflow ? 0 : null);
    };
    /** Do `action` with the draft. What is wrong with it is shown beside the field at fault. */
    const attempt = async (action: () => Promise<void>) => {
        const refuse = (found: Problem) => {
            setProblem(found);
            const step = draft.steps.findIndex(({ id }) => id === found.step);
            if (step >= 0) setSelected(step);
            else if (found.field === "name") setSelected(null);
        };
        const found = missing(draft);
        if (found) return refuse(found);
        setBusy(true);
        setProblem(null);
        try {
            await action();
        } catch (error) {
            if (error instanceof ApiHttpError && error.status === 412) setOutdated(true);
            else refuse(problemOf(error));
        } finally {
            setBusy(false);
        }
    };

    const save = async () => {
        const { workflow } = saved;
        const next = workflow ? await api.updateWorkflow(projectId, workflow, draft) : await api.createWorkflow(projectId, draft);
        setSaved({ workflow: next, definition: next.definition });
        // What was typed while it was being saved stays, as a change to save.
        setDraft((current) => (current === draft ? next.definition : current));
        toast.success(`${next.definition.name} saved`);
        await onSaved();
    };

    return {
        workflow: saved.workflow, draft, selected, problem, outdated, busy, changed, change, addFile, open, setSelected,
        // react-doctor-disable-next-line no-impure-state-updater - attempt() is no state setter: it runs the request
        save: () => attempt(save),
        tryOut: (trial: Omit<WorkflowTrial, "definition">, onStarted: (job: string) => void) =>
            attempt(async () => onStarted(await api.tryWorkflow(projectId, { ...trial, definition: draft }))),
        /** Someone else saved it meanwhile: take theirs. */
        reload: async () => {
            try {
                const { workflows } = await api.listWorkflows(projectId);
                const theirs = workflows.find(({ id }) => id === saved.workflow?.id);
                if (!theirs) throw new Error("The workflow was removed");
                open({ workflow: theirs, definition: theirs.definition });
            } catch (error) {
                toast.error(error instanceof Error ? error.message : "Could not load the workflow");
            }
        },
    };
}
