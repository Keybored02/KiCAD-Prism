import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Eye, EyeOff, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { RELEASE, RELEASE_PARAM } from "@/features/release-recipe/release";
import { ReleaseEditor } from "@/features/release-recipe/release-editor";
import * as api from "@/features/workflows/api";
import { newWorkflow } from "@/features/workflows/editor/draft";
import type { Editing } from "@/features/workflows/editor/use-editor";
import { WorkflowEditor } from "@/features/workflows/editor/workflow-editor";
import { ImportButton } from "@/features/workflows/import-button";
import { freeName, NEW_NAME } from "@/features/workflows/names";
import { hasChoices } from "@/features/workflows/run-choices";
import { RunForm } from "@/features/workflows/run-form";
import { CommitSelect, readAt, sentRevision, type RunOn } from "@/features/workflows/run-on";
import type { RunChoices, Workflow } from "@/features/workflows/types";
import { WorkflowActions } from "@/features/workflows/workflow-actions";
import { ActionCard, WorkflowCard } from "@/features/workflows/workflow-card";
import { WorkflowRun } from "@/features/workflows/workflow-run";
import { outputOriginsKey } from "@/components/output-provenance";
import { invalidateServerState, useServerState } from "@/lib/server-state";
import type { User } from "@/types/auth";

import { projectBranchesKey } from "./project-branches";

interface ShownRun {
    job: string;
    name: string;
    /** Whether it was still going when this page last heard of it. */
    active: boolean;
}

const ENDED = ["completed", "failed", "cancelled"];

/** The project's workflows: run one, follow it, and find the files of its last run. */
export function WorkflowsPanel({ projectId, user, canRun, on, onCommit, waiting }: {
    projectId: string;
    user: User | null;
    canRun: boolean;
    /** The branch and the commit that the page shows. */
    on: RunOn;
    /** Shows another commit of the branch, or its latest. */
    onCommit: (commit: string | null) => void;
    /** The branches aren't read yet, so what would run isn't known. */
    waiting: boolean;
}) {
    const list = useServerState(["project", projectId, "workflows"], (signal) => api.listWorkflows(projectId, signal));
    const [searchParams, setSearchParams] = useSearchParams();
    const showRelease = (open: boolean) => setSearchParams((current) => {
        const next = new URLSearchParams(current);
        if (open) next.set("workflow", RELEASE_PARAM);
        else next.delete("workflow");
        return next;
    });
    const [run, setRun] = useState<ShownRun | null>(null);
    const [editing, setEditing] = useState<Editing | null>(null);
    const [asking, setAsking] = useState<string | null>(null);
    const [starting, setStarting] = useState(false);
    const [showHidden, setShowHidden] = useState(false);
    const workflows = list.data?.workflows ?? [];
    const nameOf = (id: string) => workflows.find((workflow) => workflow.id === id)?.definition.name ?? "Workflow";
    const runs = useServerState(["project", projectId, "workflow-runs"], (signal) => api.listLastRuns(projectId, signal));
    // After a reload, or when someone else started one, the page picks up the run that is still going.
    const going = runs.data?.find((last) => !ENDED.includes(last.status));
    const shown = run ?? (going && list.data ? { job: going.job_id, name: nameOf(going.workflow), active: true } : null);
    const busy = waiting || starting || Boolean(shown?.active);
    // A run can commit its files and move the branch: Assets Portal shows them from there.
    const committed = () => {
        void invalidateServerState(outputOriginsKey(projectId));
        void invalidateServerState(projectBranchesKey(projectId));
    };
    const ended = () => {
        committed();
        if (shown) setRun({ ...shown, active: false });
        void runs.refresh();
    };

    const start = async (workflow: Workflow, choices?: RunChoices) => {
        setStarting(true);
        try {
            const job = await api.runWorkflow(projectId, workflow.id, on, choices);
            setAsking(null);
            setRun({ job, name: workflow.definition.name, active: true });
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to start workflow");
        } finally {
            setStarting(false);
        }
    };

    const hidden = workflows.filter((workflow) => workflow.settings.hidden).length;
    const asked = workflows.find((workflow) => workflow.id === asking);
    if (editing && list.data) {
        return (
            <WorkflowEditor
                projectId={projectId}
                on={on}
                list={list.data}
                editing={editing}
                canChoose={canRun}
                onSaved={list.refresh}
                onClose={() => setEditing(null)}
            />
        );
    }
    if (searchParams.get("workflow") === RELEASE_PARAM && list.data) {
        return <ReleaseEditor projectId={projectId} workflows={workflows} readOnly={!canRun} onClose={() => showRelease(false)} />;
    }
    return (
        <div className="themed-scrollbar min-h-0 flex-1 overflow-auto p-6">
            <div className="flex min-h-8 flex-wrap items-center gap-2">
                <Heading as="h2" level="section" className="flex-1">Workflows</Heading>
                {hidden > 0 && (
                    <Button size="sm" variant={showHidden ? "secondary" : "outline"} aria-pressed={showHidden} onClick={() => setShowHidden(!showHidden)}>
                        {showHidden ? <EyeOff /> : <Eye />}
                        Show hidden ({hidden})
                    </Button>
                )}
                {list.data?.can_create && (
                    <>
                        <ImportButton projectId={projectId} onImported={list.refresh} />
                        <Button
                            size="sm" variant="outline"
                            onClick={() => setEditing({ workflow: null, definition: newWorkflow(freeName(NEW_NAME, workflows)) })}
                        >
                            <Plus />
                            New workflow
                        </Button>
                    </>
                )}
            </div>
            <div className="mb-6 mt-1 flex min-h-8 flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <p>
                    Workflows run on {on.branch ? <span className="font-medium text-foreground">{on.branch.name}</span> : "Prism's checkout"}, at
                </p>
                <CommitSelect projectId={projectId} size="sm" className="max-w-xs" on={on} onChange={onCommit} />
                {sentRevision(on).commit && <p>The files of an older commit are kept for download.</p>}
            </div>
            {list.error && <LoadError className="mb-4" error={list.error.message} onRetry={() => void list.refresh()} />}
            {list.loading && <LoadingState label="Loading workflows" />}
            <div className="mb-6 grid grid-cols-[repeat(auto-fill,minmax(min(18rem,100%),1fr))] gap-4">
                {list.data && <ActionCard definition={RELEASE} onClick={() => showRelease(true)} />}
                {workflows.map((workflow) => {
                    if (workflow.settings.hidden && !showHidden) return null;
                    const last = runs.data?.find((candidate) => candidate.workflow === workflow.id);
                    return (
                        <WorkflowCard
                            key={workflow.id}
                            workflow={workflow}
                            disabled={busy || !canRun}
                            onRun={() => { if (hasChoices(workflow.definition)) setAsking(workflow.id); else void start(workflow); }}
                        >
                            <WorkflowActions
                                projectId={projectId}
                                workflow={workflow}
                                workflows={workflows}
                                canChoose={canRun}
                                canCreate={Boolean(list.data?.can_create)}
                                isAdmin={user?.role === "admin"}
                                onOpen={() => setEditing({ workflow, definition: workflow.definition })}
                                onLastRun={last && !shown?.active
                                    ? () => {
                                        setAsking(null);
                                        setRun({ job: last.job_id, name: workflow.definition.name, active: !ENDED.includes(last.status) });
                                    }
                                    : undefined}
                                onChanged={list.refresh}
                            />
                        </WorkflowCard>
                    );
                })}
            </div>
            {asked && !busy ? (
                <RunForm
                    key={`${readAt(on) ?? ""}:${asked.id}:${asked.etag}:${asked.settings_etag}`}
                    projectId={projectId}
                    commit={readAt(on)}
                    workflow={asked}
                    onRun={(choices) => void start(asked, choices)}
                    onCancel={() => setAsking(null)}
                />
            ) : shown && (
                <WorkflowRun key={shown.job} projectId={projectId} jobId={shown.job} name={shown.name} canRun={canRun} onEnd={ended} onCommitted={committed} />
            )}
        </div>
    );
}
