import { useState } from "react";

import { listWorkflows } from "@/features/workflows/api";
import { canBeInReleases, canMake, doesMore, RELEASE_FILES, REPLACES, type Replaced } from "@/features/workflows/in-release";
import { runChoices, type Choosing } from "@/features/workflows/run-choices";
import type { Workflow } from "@/features/workflows/types";
import { useServerState } from "@/lib/server-state";

import type { CandidateWorkflow } from "./types";

type Picked = Partial<Choosing> & { included?: boolean };

/** Prism's own export, among the ones who can make a file. */
const PRISM = "";
/** The executor's name for a release without a variant. A command gets no name instead. */
const NO_VARIANT = "default";
const variantName = (name: string) => (name === NO_VARIANT ? "" : name);

/**
 * Who makes each file of a new release, and which workflows add more files.
 *
 * It lives in the panel, so what was chosen is still there after a visit to
 * another stage. Until someone changes them, the choices are the project's own.
 */
export function useReleaseWorkflows(projectId: string, enabled: boolean, variant: string, variants: readonly string[]) {
    const list = useServerState(
        enabled ? ["project", projectId, "workflows"] : null, (signal) => listWorkflows(projectId, signal),
    );
    const [picked, setPicked] = useState<Record<string, Picked>>({});
    const [makers, setMakers] = useState<Partial<Record<Replaced, string>>>({});
    const pick = (id: string, change: Picked) => setPicked((all) => ({ ...all, [id]: { ...all[id], ...change } }));
    const listed = (list.data?.workflows ?? []).filter(isListed);
    const files = RELEASE_FILES.flatMap((file) => {
        const able = listed.filter(({ definition }) => canMake(definition, file));
        if (able.length === 0) return [];
        const own = makers[file] === PRISM || able.some(({ id }) => id === makers[file]) ? makers[file] : undefined;
        return [{
            file,
            label: REPLACES[file],
            maker: own ?? able.find(({ settings }) => settings.include_in_releases)?.id ?? PRISM,
            options: [{ value: PRISM, label: "Default" }, ...able.map(({ id, definition }) => ({ value: id, label: definition.name }))],
            choose: (maker: string) => setMakers((all) => ({ ...all, [file]: maker })),
        }];
    });
    const rows = listed.map((workflow) => {
        const { id, definition, settings } = workflow;
        const { included: wanted = settings.include_in_releases, options = settings.options, turnedOff = new Set<string>() } = picked[id] ?? {};
        const own = picked[id]?.variants;
        const choosing = { options, turnedOff, variants: own ?? new Set([variantName(variant)]) };
        const chosen = runChoices(definition, choosing, (change) => pick(id, change));
        const makes = files.flatMap(({ file, maker }) => (maker === id ? [file] : []));
        const addsMore = doesMore(workflow);
        const included = addsMore && wanted;
        return {
            workflow, makes, addsMore, included,
            // The release's own files are for its own variant.
            chosen: included ? chosen : { ...chosen, byVariant: false, ready: true },
            include: (next: boolean) => pick(id, { included: next }),
            request: {
                workflow: id,
                ...chosen.choices,
                // No variants means the release's, whichever it is in the end.
                variants: own && included ? chosen.choices.variants : [],
                makes,
                more_files: included,
            } satisfies CandidateWorkflow,
        };
    });
    const used = rows.filter(({ included, makes }) => included || makes.length > 0);
    return {
        projectId, files, rows,
        /** The workflow that makes the BOM, with its own columns, or none for Prism's. */
        bomFrom: rows.find(({ makes }) => makes.includes("bom"))?.workflow.definition.name ?? "",
        variants: variants.filter((name) => variantName(name) !== ""),
        error: list.error,
        refresh: list.refresh,
        ready: !(enabled && list.loading) && used.every(({ chosen }) => chosen.ready),
        request: used.map(({ request }) => request),
    };
}

export type ReleaseWorkflows = ReturnType<typeof useReleaseWorkflows>;

/** A hidden workflow is listed only if the project includes it. */
function isListed(workflow: Workflow): boolean {
    return canBeInReleases(workflow) && (!workflow.settings.hidden || workflow.settings.include_in_releases);
}
