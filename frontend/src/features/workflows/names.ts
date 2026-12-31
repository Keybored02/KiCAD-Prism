import type { Workflow } from "./types";

export const NEW_NAME = "New workflow";

/** `name`, or `name copy`, `name copy 2`… when a workflow of the project already has it. */
export function freeName(name: string, workflows: readonly Workflow[]): string {
    const taken = new Set(workflows.map((workflow) => workflow.definition.name.toLowerCase()));
    const base = name.slice(0, 110);
    let candidate = name;
    for (let copy = 1; taken.has(candidate.toLowerCase()); copy += 1) candidate = copy === 1 ? `${base} copy` : `${base} copy ${copy}`;
    return candidate;
}
