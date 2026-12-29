import { fetchChecked, fetchDesignJson, fetchJson } from "@/lib/api";

import type { LastRun, RunChoices, Workflow, WorkflowDefinition, WorkflowList, WorkflowSettings } from "./types";

const project = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}`;
const definitions = (projectId: string) => `${project(projectId)}/workflow-definitions`;
const one = (projectId: string, workflow: Workflow) => `${definitions(projectId)}/${encodeURIComponent(workflow.id)}`;

export const listWorkflows = (projectId: string, signal?: AbortSignal) =>
    fetchJson<WorkflowList>(definitions(projectId), { signal }, "Could not load the workflows");

export const listLastRuns = (projectId: string, signal?: AbortSignal) =>
    fetchJson<LastRun[]>(`${project(projectId)}/workflow-runs`, { signal }, "Could not load the last runs");

export async function listVariants(projectId: string, signal?: AbortSignal): Promise<string[]> {
    const { data } = await fetchDesignJson<{ variants: { name: string }[] }>(`${project(projectId)}/variants`, { signal });
    return data.variants.map((variant) => variant.name);
}

export async function runWorkflow(projectId: string, workflow: string, choices?: RunChoices): Promise<string> {
    const body = JSON.stringify({ type: workflow, ...choices });
    const { job_id: job } = await fetchJson<{ job_id: string }>(
        `${project(projectId)}/workflows`, { method: "POST", body }, "Failed to start workflow",
    );
    return job;
}

export async function commitRun(projectId: string, jobId: string): Promise<string> {
    const { job_id: job } = await fetchJson<{ job_id: string }>(
        `${project(projectId)}/workflow-runs/${encodeURIComponent(jobId)}/commit`,
        { method: "POST" },
        "Could not commit the files",
    );
    return job;
}

export const duplicateWorkflow = (projectId: string, definition: WorkflowDefinition, name: string) =>
    fetchJson<Workflow>(
        definitions(projectId),
        { method: "POST", body: JSON.stringify({ ...definition, name }) },
        "Could not duplicate the workflow",
    );

export const importWorkflow = (projectId: string, exported: { workflow: unknown }, name: string) =>
    fetchJson<Workflow>(
        `${definitions(projectId)}/import?${new URLSearchParams({ name })}`,
        { method: "POST", body: JSON.stringify(exported) },
        "Could not import the workflow",
    );

export const exportUrl = (projectId: string, workflow: Workflow) => `${one(projectId, workflow)}/export`;

export const saveSettings = (projectId: string, workflow: Workflow, settings: WorkflowSettings) =>
    fetchChecked(
        `${one(projectId, workflow)}/settings`,
        { method: "PUT", headers: { "If-Match": workflow.settings_etag }, body: JSON.stringify(settings) },
        "Could not save the options",
    );

export const shareWorkflow = (projectId: string, workflow: Workflow, shared: boolean) =>
    fetchChecked(
        `${one(projectId, workflow)}/sharing`,
        { method: "PUT", headers: { "If-Match": workflow.etag }, body: JSON.stringify({ shared }) },
        "Could not change the sharing",
    );

export const resetWorkflow = (projectId: string, workflow: Workflow) =>
    fetchChecked(
        `${one(projectId, workflow)}/reset`,
        { method: "POST", headers: { "If-Match": workflow.etag } },
        "Could not reset the workflow",
    );

export const removeWorkflow = (projectId: string, workflow: Workflow) =>
    fetchChecked(
        one(projectId, workflow),
        { method: "DELETE", headers: { "If-Match": workflow.etag } },
        "Could not remove the workflow",
    );
