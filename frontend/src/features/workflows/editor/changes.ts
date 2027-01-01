import type { WorkflowDefinition, WorkflowOption, WorkflowStep } from "../types";
import { WORKFLOW_ICONS } from "../workflow-icon";
import { IN_RELEASE, inRelease, SAVE_TO } from "./labels";

export interface Change {
    what: string;
    before?: string;
    after?: string;
}

/** What differs between two versions of a workflow, one line for each field. */
export function changes(before: WorkflowDefinition, after: WorkflowDefinition): Change[] {
    const [old, now] = [lines(before), lines(after)];
    return [...new Map([...old, ...now]).keys()]
        .flatMap((key) => {
            const [was, is] = [old.get(key), now.get(key)];
            return was?.value === is?.value ? [] : [{ what: (is ?? was)!.what, before: was?.value, after: is?.value }];
        });
}

type Lines = Map<string, { what: string; value: string }>;

function lines({ name, description, icon, save_to: saveTo, steps, options, files }: WorkflowDefinition): Lines {
    const found: Lines = new Map();
    const add = (key: string, what: string, value: string) => { if (value) found.set(key, { what, value }); };
    add("name", "Name", name);
    add("description", "Description", description);
    add("icon", "Icon", WORKFLOW_ICONS[icon]?.[0] ?? icon);
    add("save_to", "Commit to", SAVE_TO[saveTo]);
    add("steps", "Steps", steps.map((step) => step.name).join(", "));
    for (const step of steps) {
        add(`step ${step.id} command`, `${step.name}: command`, step.command);
        add(`step ${step.id} keep`, `${step.name}: files to keep`, step.keep.map(keepText).join("\n"));
        add(`step ${step.id} run`, `${step.name}: how it runs`, runText(step));
    }
    for (const [key, option] of Object.entries(options)) add(`option ${key}`, `Option ${option.label}`, optionText(option));
    for (const file of files) add(`file ${file.name}`, `File ${file.name}`, file.sha256.slice(0, 12));
    return found;
}

const keepText = (keep: WorkflowStep["keep"][number]) =>
    [keep.files, keep.to && `to ${keep.to}`, `(${IN_RELEASE[inRelease(keep)]}${keep.attach ? ", attached" : ""})`].filter(Boolean).join(" ");

const runText = (step: WorkflowStep) => [
    step.runs === "variant" ? "for each variant" : "once",
    step.in_project && "in a copy of the project",
    step.optional && "can be turned off",
    `${step.timeout_seconds} s`,
].filter(Boolean).join(", ");

function optionText(option: WorkflowOption): string {
    if (option.type === "switch") return `${option.value}, ${option.default ? "on" : "off"}`;
    if (option.type === "choice") {
        return option.choices.map(({ label, value }) => `${label} = ${value}${value === option.default ? " (default)" : ""}`).join("\n");
    }
    if (option.type === "text") return option.default || "empty";
    const limits = [option.minimum != null && `from ${option.minimum}`, option.maximum != null && `to ${option.maximum}`].filter(Boolean);
    return [String(option.default), ...limits].join(" ");
}
