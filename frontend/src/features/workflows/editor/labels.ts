import { REPLACES } from "../in-release";
import type { WorkflowDefinition, WorkflowKeep, WorkflowOption } from "../types";

export const SAVE_TO: Record<WorkflowDefinition["save_to"], string> = {
    design: "Design outputs",
    manufacturing: "Manufacturing outputs",
    renders: "Renders",
};

const DOMAINS: Record<WorkflowKeep["domain"], string> = {
    bare_board: "Board file",
    assembly: "Assembly file",
    documentation: "Document",
};

/** What a file is in a release: one more file, signed off with others of its kind, or what Prism would export itself. */
export const IN_RELEASE = { ...DOMAINS, ...REPLACES };

export const inRelease = ({ domain, replaces }: WorkflowKeep): keyof typeof IN_RELEASE => replaces || domain;

export function withInRelease(keep: WorkflowKeep, chosen: keyof typeof IN_RELEASE): WorkflowKeep {
    return isReplacement(chosen) ? { ...keep, replaces: chosen, attach: false } : { ...keep, domain: chosen, replaces: "" };
}

const isReplacement = (chosen: keyof typeof IN_RELEASE): chosen is keyof typeof REPLACES => chosen in REPLACES;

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
