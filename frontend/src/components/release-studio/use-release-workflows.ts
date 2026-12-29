import { useState } from "react";

import { listWorkflows } from "@/features/workflows/api";
import { runChoices, type Choosing } from "@/features/workflows/run-choices";
import type { Workflow } from "@/features/workflows/types";
import { useServerState } from "@/lib/server-state";

import type { CandidateWorkflow } from "./types";

type Picked = Partial<Choosing> & { included?: boolean };

/** The executor's name for a release without a variant. A command gets no name instead. */
const NO_VARIANT = "default";
const variantName = (name: string) => (name === NO_VARIANT ? "" : name);

/**
 * Which workflows a new release includes, and with what.
 *
 * It lives in the panel, so what was chosen is still there after a visit to
 * another stage. Until someone changes them, the choices are the project's own.
 */
export function useReleaseWorkflows(projectId: string, enabled: boolean, variant: string, variants: readonly string[]) {
    const list = useServerState(
        enabled ? ["project", projectId, "workflows"] : null, (signal) => listWorkflows(projectId, signal),
    );
    const [picked, setPicked] = useState<Record<string, Picked>>({});
    const pick = (id: string, change: Picked) => setPicked((all) => ({ ...all, [id]: { ...all[id], ...change } }));
    const rows = (list.data?.workflows ?? []).flatMap((workflow) => {
        if (!canBeIncluded(workflow)) return [];
        const { id, definition, settings } = workflow;
        const { included = settings.include_in_releases, options = settings.options, turnedOff = new Set<string>() } = picked[id] ?? {};
        const own = picked[id]?.variants;
        const choosing = { options, turnedOff, variants: own ?? new Set([variantName(variant)]) };
        const chosen = runChoices(definition, choosing, (change) => pick(id, change));
        return [{
            workflow, included, chosen,
            include: (next: boolean) => pick(id, { included: next }),
            // No variants means the release's, whichever it is in the end.
            request: { workflow: id, ...chosen.choices, variants: own ? chosen.choices.variants : [] } satisfies CandidateWorkflow,
        }];
    });
    return {
        projectId, rows,
        variants: variants.filter((name) => variantName(name) !== ""),
        error: list.error,
        refresh: list.refresh,
        ready: !(enabled && list.loading) && rows.every((row) => !row.included || row.chosen.ready),
        request: rows.flatMap((row) => (row.included ? [row.request] : [])),
    };
}

export type ReleaseWorkflows = ReturnType<typeof useReleaseWorkflows>;

/** A release already exports the files of Prism's three. A hidden one is listed only if the project includes it. */
function canBeIncluded({ origin, settings }: Workflow): boolean {
    return origin !== "prism" && (!settings.hidden || settings.include_in_releases);
}
