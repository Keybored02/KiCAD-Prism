import type { Workflow, WorkflowDefinition, WorkflowList, WorkflowStep } from "./types";

export const stepOf = (id: string, fields: Partial<WorkflowStep> = {}): WorkflowStep => ({
    id, name: id, command: `make ${id}`, keep: [], runs: "once", in_project: false, optional: false, timeout_seconds: 120, ...fields,
});

export const DEFINITION: WorkflowDefinition = {
    name: "Design Outputs", description: "Schematic PDF", icon: "", save_to: "design", options: {}, steps: [stepOf("jobset")], files: [],
};

export const workflow = (id: string, fields: Partial<Workflow> = {}, definition: Partial<WorkflowDefinition> = {}): Workflow => ({
    id, origin: "prism", shared: false, projects_using: 0, customized: false, can_edit: true, version: 1,
    etag: `"${id}-1"`, settings_etag: `"${id}-s"`,
    definition: { ...DEFINITION, ...definition },
    missing_files: [],
    settings: { options: {}, after_run: "commit", save_to: "", include_in_releases: false, hidden: false },
    ...fields,
});

export const listOf = (workflows: Workflow[], fields: Partial<WorkflowList> = {}): WorkflowList => ({
    workflows, jobset: null, separate_steps: {}, can_create: true, commands: [],
    folders: { design: "Design-Outputs", manufacturing: "Manufacturing-Outputs", renders: "assets/renders" },
    ...fields,
});
