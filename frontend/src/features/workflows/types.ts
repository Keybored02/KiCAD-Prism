/** What the workflow routes of a project take and return. */

export type OptionValue = string | number | boolean;

export type WorkflowOption =
    | { type: "text"; label: string; default: string }
    | { type: "number"; label: string; minimum?: number | null; maximum?: number | null; default: number }
    | { type: "choice"; label: string; choices: { label: string; value: string }[]; default: string }
    | { type: "switch"; label: string; value: string; default: boolean };

export interface WorkflowKeep {
    files: string;
    /** Inside the folder of `save_to`. With a `/` at the end it is a folder, otherwise the file's new name. */
    to: string;
    domain: "bare_board" | "assembly" | "documentation";
    /** The files a release would export itself. These take their place. */
    replaces: "" | "gerbers" | "drill" | "bom" | "positions";
    /** A published release has these files on their own too, beside its zip. */
    attach: boolean;
}

export interface WorkflowStep {
    /** Names the step in the commands of later ones, as `{steps.id}`. */
    id: string;
    name: string;
    command: string;
    keep: WorkflowKeep[];
    runs: "once" | "variant";
    in_project: boolean;
    optional: boolean;
    timeout_seconds: number;
}

export interface WorkflowFile {
    name: string;
    sha256: string;
}

export interface WorkflowDefinition {
    name: string;
    description: string;
    save_to: "design" | "manufacturing" | "renders";
    options: Record<string, WorkflowOption>;
    steps: WorkflowStep[];
    files: WorkflowFile[];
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
    version: number;
    definition: WorkflowDefinition;
    settings: WorkflowSettings;
    etag: string;
    settings_etag: string;
}

export interface WorkflowDestination {
    id: string;
    name: string;
    /** What it writes, as `WorkflowKeep.files` says it. */
    files: string;
    /** The Gerbers, drill files, BOM and positions among them. */
    sources: WorkflowKeep[];
}

export interface WorkflowVersion {
    version: number;
    created_at: string;
    created_by: string;
    /** One of Prism's went back to Prism's version. */
    default: boolean;
}

export interface WorkflowList {
    workflows: Workflow[];
    /** The project's KiCad jobset. */
    jobset: { file: string; destinations: WorkflowDestination[] } | null;
    /** Prism's own workflows with one step for each file, by id. */
    separate_steps: Record<string, WorkflowDefinition>;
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

/** A run from the editor, of a workflow saved or not. It never commits. */
export interface WorkflowTrial extends RunChoices {
    definition: WorkflowDefinition;
    commit: string;
    /** The last step to run, or every step. */
    until: string;
    /** Run it again and say which files differ. */
    twice: boolean;
}

/** What a workflow's job leaves in its result. The three of Prism, unchanged, run another job without these. */
export interface RunResult {
    file_count?: number;
    commit_job_id?: string | null;
    trial?: boolean;
    /** The files that two runs of a trial don't agree on. */
    changes?: string[] | null;
}
