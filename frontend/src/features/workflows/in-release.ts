import type { Workflow, WorkflowDefinition, WorkflowKeep } from "./types";

export type Replaced = Exclude<WorkflowKeep["replaces"], "">;

/** The files a release has one set of. */
export const REPLACES: Record<Replaced, string> = {
    gerbers: "Gerbers",
    drill: "Drill files",
    bom: "BOM",
    positions: "Positions",
};

/** A release exports what the other two of Prism's own make in its own way. */
export const canBeInReleases = ({ id, origin }: Workflow): boolean => origin !== "prism" || id === "manufacturing";

/** The release's own files, in the order they are shown. */
export const RELEASE_FILES: readonly Replaced[] = ["gerbers", "drill", "bom", "positions"];

/** Whether a workflow can make these files of a release in place of Prism. */
export const canMake = ({ steps }: WorkflowDefinition, file: Replaced): boolean =>
    steps.some(({ keep }) => keep.some(({ replaces }) => replaces === file));

/** Whether a workflow does more than make the release's own files. It may only check something, and keep nothing. */
export function doesMore({ origin, definition }: Workflow): boolean {
    const kept = definition.steps.flatMap(({ keep }) => keep);
    return origin !== "prism" && (kept.length === 0 || kept.some(({ replaces }) => !replaces));
}

/** "Gerbers, drill files and BOM", for the middle of a sentence. */
export function releaseFiles(replaced: readonly string[], more: readonly string[] = []): string {
    const wanted = new Set(replaced);
    const names = Object.entries(REPLACES).flatMap(([key, name]) => {
        if (!wanted.has(key)) return [];
        return [key === "drill" || key === "positions" ? name.toLowerCase() : name];
    });
    names.push(...more);
    return [names.slice(0, -1).join(", "), names.at(-1)].filter(Boolean).join(" and ");
}
