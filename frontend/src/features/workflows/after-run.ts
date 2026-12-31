import type { SaveTo, Workflow, WorkflowDefinition, WorkflowSettings } from "./types";

/** What happens to the files of a run: committed to one of the project's folders, or kept for download. */
export type AfterRun = SaveTo | "download";

export const NO_CHOICES: WorkflowSettings = { options: {}, after_run: "commit", save_to: "", include_in_releases: false, hidden: false };

export const afterRun = (definition: WorkflowDefinition, settings: WorkflowSettings): AfterRun =>
    (settings.after_run === "download" ? "download" : settings.save_to || definition.save_to);

export const afterRunLabels = (folders: Record<SaveTo, string>): Record<AfterRun, string> => ({
    manufacturing: `Commit to ${folders.manufacturing}`,
    design: `Commit to ${folders.design}`,
    renders: `Commit to ${folders.renders}`,
    download: "Keep for download",
});

/** The workflow as this project uses it, for a copy that has no choices of its own. */
export const asUsed = ({ definition, settings }: Workflow): WorkflowDefinition =>
    (settings.save_to ? { ...definition, save_to: settings.save_to } : definition);

/** Whether the project alone has the workflow. The folder is then part of it, otherwise only this project's choice. */
export const isOwn = (workflow: Workflow | null) => !workflow || (workflow.origin === "project" && !workflow.shared);

const inOrder = ({ options, ...rest }: WorkflowSettings) => JSON.stringify([Object.entries(rest).sort(), Object.entries(options).sort()]);

export const sameSettings = (one: WorkflowSettings, other: WorkflowSettings) => inOrder(one) === inOrder(other);
