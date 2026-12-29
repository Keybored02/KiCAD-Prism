import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import * as api from "@/features/workflows/api";
import type { Editing } from "@/features/workflows/editor/use-editor";
import { WorkflowEditor } from "@/features/workflows/editor/workflow-editor";
import { NewWorkflowButton } from "@/features/workflows/new-workflow-button";
import { hasChoices } from "@/features/workflows/run-choices";
import { RunForm } from "@/features/workflows/run-form";
import type { RunChoices, Workflow } from "@/features/workflows/types";
import { WorkflowActions } from "@/features/workflows/workflow-actions";
import { WorkflowCard } from "@/features/workflows/workflow-card";
import { WorkflowRun } from "@/features/workflows/workflow-run";
import { useServerState } from "@/lib/server-state";
import type { User } from "@/types/auth";

interface ShownRun {
    job: string;
    name: string;
    /** Whether it was still going when this page last heard of it. */
    active: boolean;
}

const ENDED = ["completed", "failed", "cancelled"];

/** The project's workflows: run one, follow it, and find the files of its last run. */
export function WorkflowsPanel({ projectId, user, canRun }: { projectId: string, user: User | null, canRun: boolean }) {
    const list = useServerState(["project", projectId, "workflows"], (signal) => api.listWorkflows(projectId, signal));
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
    const busy = starting || Boolean(shown?.active);
    const ended = () => {
        if (shown) setRun({ ...shown, active: false });
        void runs.refresh();
    };

    const start = async (workflow: Workflow, choices?: RunChoices) => {
        setStarting(true);
        try {
            const job = await api.runWorkflow(projectId, workflow.id, choices);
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
                list={list.data}
                editing={editing}
                onSaved={list.refresh}
                onClose={() => setEditing(null)}
            />
        );
    }
    return (
        <div className="max-w-5xl">
            <div className="mb-4 flex min-h-8 flex-wrap items-center gap-2">
                <Heading as="h2" level="section" className="flex-1">Workflows</Heading>
                {hidden > 0 && (
                    <Button size="sm" variant={showHidden ? "secondary" : "ghost"} aria-pressed={showHidden} onClick={() => setShowHidden(!showHidden)}>
                        Hidden ({hidden})
                    </Button>
                )}
                {list.data?.can_create && (
                    <NewWorkflowButton
                        projectId={projectId}
                        workflows={workflows}
                        onNew={(definition) => setEditing({ workflow: null, definition })}
                        onImported={list.refresh}
                    />
                )}
            </div>
            {list.error && <LoadError className="mb-4" error={list.error.message} onRetry={() => void list.refresh()} />}
            {list.loading && <LoadingState label="Loading workflows" />}
            <div className="mb-8 grid grid-cols-1 gap-6 md:grid-cols-3">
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
                    key={`${asked.id}:${asked.etag}:${asked.settings_etag}`}
                    projectId={projectId}
                    workflow={asked}
                    onRun={(choices) => void start(asked, choices)}
                    onCancel={() => setAsking(null)}
                />
            ) : shown && (
                <WorkflowRun key={shown.job} projectId={projectId} jobId={shown.job} name={shown.name} canRun={canRun} onEnd={ended} />
            )}
        </div>
    );
}
