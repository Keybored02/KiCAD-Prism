import type { Workflow, WorkflowDefinition, WorkflowStep } from "./types";

export const stepOf = (id: string, fields: Partial<WorkflowStep> = {}): WorkflowStep => ({
    id, name: id, command: `make ${id}`, keep: [], runs: "once", in_project: false, optional: false, timeout_seconds: 120, ...fields,
});

export const DEFINITION: WorkflowDefinition = {
    name: "Design Outputs", description: "Schematic PDF", save_to: "design", options: {}, steps: [stepOf("jobset")], files: [],
};

export const workflow = (id: string, fields: Partial<Workflow> = {}, definition: Partial<WorkflowDefinition> = {}): Workflow => ({
    id, origin: "prism", shared: false, projects_using: 0, customized: false, can_edit: true, version: 1,
    etag: `"${id}-1"`, settings_etag: `"${id}-s"`,
    definition: { ...DEFINITION, ...definition },
    settings: { options: {}, after_run: "commit", include_in_releases: false, hidden: false },
    ...fields,
});
