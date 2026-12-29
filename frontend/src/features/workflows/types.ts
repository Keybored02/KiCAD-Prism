/** What the workflow routes of a project return. The step fields are the ones this page reads. */

export type OptionValue = string | number | boolean;

export type WorkflowOption =
    | { type: "text"; label: string; default: string }
    | { type: "number"; label: string; minimum?: number | null; maximum?: number | null; default: number }
    | { type: "choice"; label: string; choices: { label: string; value: string }[]; default: string }
    | { type: "switch"; label: string; value: string; default: boolean };

export interface WorkflowStep {
    id: string;
    name: string;
    runs: "once" | "variant";
    optional: boolean;
}

export interface WorkflowDefinition {
    name: string;
    description: string;
    save_to: "design" | "manufacturing" | "renders";
    options: Record<string, WorkflowOption>;
    steps: WorkflowStep[];
}

export interface WorkflowSettings {
    options: Record<string, OptionValue>;
    after_run: "commit" | "download";
    include_in_releases: boolean;
    hidden: boolean;
}

export interface Workflow {
    id: string;
    origin: "prism" | "project" | "shared";
    shared: boolean;
    projects_using: number;
    customized: boolean;
    can_edit: boolean;
    definition: WorkflowDefinition;
    settings: WorkflowSettings;
    etag: string;
    settings_etag: string;
}

export interface WorkflowList {
    workflows: Workflow[];
    can_create: boolean;
}

export interface LastRun {
    job_id: string;
    workflow: string;
    status: string;
    created_at: string;
}

/** What whoever starts a workflow chose. */
export interface RunChoices {
    options: Record<string, OptionValue>;
    variants: string[];
    turned_off: string[];
}

/** What a workflow's job leaves in its result. The three of Prism, unchanged, run another job without these. */
export interface RunResult {
    file_count?: number;
    commit_job_id?: string | null;
}
