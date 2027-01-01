import { ApiHttpError, fetchChecked, fetchDesignJson, fetchJson } from "@/lib/api";

import { asUsed } from "./after-run";
import { freeName } from "./names";
import { sentRevision, type RunOn } from "./run-on";
import type {
    LastRun, RunChoices, Workflow, WorkflowDefinition, WorkflowFile, WorkflowList, WorkflowSettings, WorkflowTrial, WorkflowVersion,
} from "./types";

const project = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}`;
const definitions = (projectId: string) => `${project(projectId)}/workflow-definitions`;
const one = (projectId: string, workflow: Workflow) => `${definitions(projectId)}/${encodeURIComponent(workflow.id)}`;

export const listWorkflows = (projectId: string, signal?: AbortSignal) =>
    fetchJson<WorkflowList>(definitions(projectId), { signal }, "Could not load the workflows");

export const listLastRuns = (projectId: string, signal?: AbortSignal) =>
    fetchJson<LastRun[]>(`${project(projectId)}/workflow-runs`, { signal }, "Could not load the last runs");

export async function listVariants(projectId: string, commit?: string, signal?: AbortSignal): Promise<string[]> {
    const { data } = await fetchDesignJson<{ variants: { name: string }[] }>(
        `${project(projectId)}/variants${commit ? `?commit=${encodeURIComponent(commit)}` : ""}`, { signal },
    );
    return data.variants.map((variant) => variant.name);
}

export async function runWorkflow(projectId: string, workflow: string, on: RunOn, choices?: RunChoices): Promise<string> {
    const body = JSON.stringify({ type: workflow, ...sentRevision(on), ...choices });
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

export const createWorkflow = (projectId: string, definition: WorkflowDefinition) =>
    fetchJson<Workflow>(
        definitions(projectId),
        { method: "POST", body: JSON.stringify(definition) },
        "Could not save the workflow",
    );

export const updateWorkflow = (projectId: string, workflow: Workflow, definition: WorkflowDefinition) =>
    fetchJson<Workflow>(
        one(projectId, workflow),
        { method: "PUT", body: JSON.stringify(definition), headers: { "If-Match": workflow.etag } },
        "Could not save the workflow",
    );

export async function tryWorkflow(projectId: string, trial: WorkflowTrial): Promise<string> {
    const { job_id: job } = await fetchJson<{ job_id: string }>(
        `${definitions(projectId)}/try`, { method: "POST", body: JSON.stringify(trial) }, "Could not try the workflow",
    );
    return job;
}

/** The file is kept once a workflow that names it is saved. */
export function uploadFile(projectId: string, file: File): Promise<WorkflowFile> {
    const body = new FormData();
    body.append("file", file);
    return fetchJson<WorkflowFile>(`${definitions(projectId)}/files`, { method: "POST", body }, `Could not upload ${file.name}`);
}

export const fileUrl = (projectId: string, workflow: Workflow, file: WorkflowFile) =>
    `${one(projectId, workflow)}/files/${encodeURIComponent(file.sha256)}`;

export const listVersions = (projectId: string, workflow: Workflow, signal?: AbortSignal) =>
    fetchJson<WorkflowVersion[]>(`${one(projectId, workflow)}/versions`, { signal }, "Could not load the versions");

export const readVersion = (projectId: string, workflow: Workflow, version: number, signal?: AbortSignal) =>
    fetchJson<WorkflowDefinition>(`${one(projectId, workflow)}/versions/${version}`, { signal }, "Could not load this version");

/** A file that Export wrote. The server refuses one that lacks files it uses, unless `withoutFiles`. */
export function importWorkflow(projectId: string, file: File, withoutFiles = false): Promise<Workflow> {
    const body = new FormData();
    body.append("file", file);
    return fetchJson<Workflow>(
        `${definitions(projectId)}/import${withoutFiles ? "?without_files=true" : ""}`, { method: "POST", body }, "Could not import the workflow",
    );
}

/** The files that an import was refused for, or null when something else is wrong. */
export function filesMissing(error: unknown): string[] | null {
    if (!(error instanceof ApiHttpError) || error.code !== "files_missing") return null;
    return Array.isArray(error.payload.missing) ? error.payload.missing.map(String) : [];
}

/** Prism keeps the files of every project together, so they are there already. The copy takes a free name. */
export async function copyWorkflow(workflow: Workflow, target: string): Promise<Workflow> {
    const { workflows } = await listWorkflows(target);
    return createWorkflow(target, { ...asUsed(workflow), name: freeName(workflow.definition.name, workflows) });
}

export const exportUrl = (projectId: string, workflow: Workflow) => `${one(projectId, workflow)}/export`;

export const saveSettings = (projectId: string, workflow: Workflow, settings: WorkflowSettings) =>
    fetchJson<Workflow>(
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
