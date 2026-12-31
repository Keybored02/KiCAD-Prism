import type { WorkflowDefinition, WorkflowDestination, WorkflowFile, WorkflowOption, WorkflowStep } from "../types";

/** A placeholder, after the two that only look like one: `{{name}}` is text, `${name}` belongs to KiCad and the shell. */
const BRACES = /\{\{[A-Za-z][\w.-]*\}\}|\$\{[^}]*\}|\{([A-Za-z][\w.-]*)\}/g;
const JOBSET = /(\bjobset run\b.*\s--output[ =])(\S+)/;

/** What is wrong with a draft, and where. */
export interface Problem {
    message: string;
    step?: string;
    field?: string;
    option?: string;
}

/** `text` as the id of a step or an option, and one that `taken` doesn't have. */
export function freeId(text: string, taken: readonly string[], fallback: string): string {
    const base = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 56).replace(/^-|-$/g, "") || fallback;
    const used = new Set(taken);
    let id = base;
    for (let count = 2; used.has(id); count += 1) id = `${base}-${count}`;
    return id;
}

export function newStep(steps: readonly WorkflowStep[]): WorkflowStep {
    return {
        id: freeId("step", steps.map((step) => step.id), "step"),
        name: "New step",
        command: "",
        keep: [{ files: "*", to: "", domain: "documentation", replaces: "", attach: false }],
        runs: "once",
        in_project: false,
        optional: false,
        timeout_seconds: 120,
    };
}

export function newWorkflow(name: string, fields: Partial<WorkflowDefinition> = {}): WorkflowDefinition {
    return { name, description: "", icon: "", save_to: "manufacturing", options: {}, steps: [newStep([])], files: [], ...fields };
}

const otherIds = ({ steps }: WorkflowDefinition, index: number) => steps.flatMap(({ id }, at) => (at === index ? [] : [id]));

const withSteps = (definition: WorkflowDefinition, steps: WorkflowStep[]): WorkflowDefinition => ({ ...definition, steps });

export const changeStep = (definition: WorkflowDefinition, index: number, fields: Partial<WorkflowStep>) =>
    withSteps(definition, definition.steps.map((step, at) => (at === index ? { ...step, ...fields } : step)));

/** The step's id follows its name, and so do the commands that use it. */
export function renameStep(definition: WorkflowDefinition, index: number, name: string): WorkflowDefinition {
    const { id: old } = definition.steps[index];
    const id = freeId(name, otherIds(definition, index), "step");
    return withSteps(definition, definition.steps.map((step, at) => (
        at === index ? { ...step, id, name } : { ...step, command: withPlaceholder(step.command, `steps.${old}`, `steps.${id}`) }
    )));
}

export const removeStep = (definition: WorkflowDefinition, index: number) =>
    withSteps(definition, definition.steps.filter((_, at) => at !== index));

/** Other steps in place of one, such as Prism's for the jobset. */
export function replaceStep(definition: WorkflowDefinition, index: number, steps: readonly WorkflowStep[]): WorkflowDefinition {
    const taken = otherIds(definition, index);
    const fresh = steps.map((step) => ({ ...step, id: freeId(step.id, taken, "step") }));
    return withSteps(definition, definition.steps.flatMap((step, at) => (at === index ? fresh : [step])));
}

export function moveStep(definition: WorkflowDefinition, from: number, to: number): WorkflowDefinition {
    const steps = [...definition.steps];
    steps.splice(to, 0, ...steps.splice(from, 1));
    return withSteps(definition, steps);
}

function withPlaceholder(text: string, old: string, next: string): string {
    return text.replace(BRACES, (match, name: string | undefined) => (name === old ? `{${next}}` : match));
}

/** Add an option, change one, or remove it. Its key stays, because projects keep their values by key. */
export function changeOption(definition: WorkflowDefinition, key: string, option: WorkflowOption | null): WorkflowDefinition {
    const options = { ...definition.options };
    if (option) options[key] = option;
    else delete options[key];
    return { ...definition, options };
}

/** The jobset's destination that a command runs, or null for any other command. */
export const destinationOf = (command: string): string | null => JOBSET.exec(command)?.[2] ?? null;

/** The step running another destination of the jobset. It keeps what that destination writes. */
export function withDestination(step: WorkflowStep, destination: WorkflowDestination): Partial<WorkflowStep> {
    const rest = step.keep.find(({ replaces }) => !replaces) ?? newStep([]).keep[0];
    return {
        command: step.command.replace(JOBSET, (_, before: string) => `${before}${destination.id}`),
        // The first row that keeps a file says what it is, so the one for all the rest comes last.
        keep: [...destination.sources, { ...rest, files: destination.files }],
    };
}

/** What has to be filled in before the server can check the rest. */
export function missing(definition: WorkflowDefinition): Problem | null {
    if (!definition.name.trim()) return { message: "The workflow needs a name", field: "name" };
    for (const step of definition.steps) {
        const problem = (field: string, message: string): Problem => ({ step: step.id, field, message });
        if (!step.name.trim()) return problem("name", "The step needs a name");
        if (!step.command.trim()) return problem("command", "The step needs a command");
        if (step.keep.some((keep) => !keep.files.trim())) return problem("keep", "Name the files, such as *.pdf");
        if (!Number.isInteger(step.timeout_seconds) || step.timeout_seconds < 1 || step.timeout_seconds > 3600) {
            return problem("timeout", "From 1 to 3600 seconds");
        }
    }
    return null;
}

export const sameDefinition = (one: WorkflowDefinition, other: WorkflowDefinition) =>
    JSON.stringify(one) === JSON.stringify(other);

/** Whether both do the same, whatever their names, descriptions and icons are. */
export const sameSteps = (one: WorkflowDefinition, other: WorkflowDefinition) =>
    JSON.stringify([one.steps, one.options, one.files]) === JSON.stringify([other.steps, other.options, other.files]);

/** The workflow with the file. One with the same name gives it its place. */
export const withFile = (definition: WorkflowDefinition, file: WorkflowFile): WorkflowDefinition =>
    ({ ...definition, files: [...definition.files.filter(({ name }) => name !== file.name), file] });
