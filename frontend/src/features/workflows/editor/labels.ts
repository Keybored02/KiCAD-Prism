import type { WorkflowDefinition, WorkflowKeep, WorkflowOption } from "../types";

export const SAVE_TO: Record<WorkflowDefinition["save_to"], string> = {
    design: "Design outputs",
    manufacturing: "Manufacturing outputs",
    renders: "Renders",
};

/** Who signs a file off in a release. */
export const DOMAINS: Record<WorkflowKeep["domain"], string> = {
    bare_board: "Board",
    assembly: "Assembly",
    documentation: "Documentation",
};

export const OPTION_TYPES: Record<WorkflowOption["type"], string> = {
    text: "Text",
    number: "Number",
    choice: "Choice",
    switch: "On or off",
};

export const choicesOf = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));

/** `value` as one of the keys of `labels`, for a menu that only knows text. */
export function keyOf<Key extends string>(labels: Record<Key, string>, value: string): Key {
    return Object.keys(labels).find((key) => key === value) as Key;
}
