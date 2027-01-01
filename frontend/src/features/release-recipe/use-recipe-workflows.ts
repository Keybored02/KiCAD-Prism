import { useState } from "react";

import { canBeInReleases, canMake, doesMore, RELEASE_FILES, REPLACES, type Replaced } from "@/features/workflows/in-release";
import { runChoices, type Choosing } from "@/features/workflows/run-choices";
import type { CandidateWorkflow } from "@/components/release-studio/types";
import type { OptionValue, Workflow } from "@/features/workflows/types";

type Picked = Partial<Choosing> & { included?: boolean };

/** Prism's own export, among the ones who can make a file. */
const PRISM = "";
/** Holes and parts are where the board is. On a panel, that is where the Gerbers of the same workflow have it. */
const FOLLOW_GERBERS: readonly Replaced[] = ["drill", "positions"];

type Makers = Partial<Record<Replaced, string>>;

/** Who makes each file of the project's releases, and which workflows add more files. It starts from what was saved. */
export function useRecipeWorkflows(workflows: readonly Workflow[], saved: readonly CandidateWorkflow[]) {
    const [picked, setPicked] = useState(() => Object.fromEntries(saved.map((one) => [one.workflow, startOf(one)])));
    const [makers, setMakers] = useState<Makers>(
        () => Object.fromEntries(saved.flatMap(({ workflow, makes }) => makes.map((file) => [file, workflow]))),
    );
    const pick = (id: string, change: Picked) => setPicked((all) => ({ ...all, [id]: { ...all[id], ...change } }));
    const inRecipe = new Set(saved.map(({ workflow }) => workflow));
    // A hidden workflow is listed only if the release uses it.
    const listed = workflows.filter((one) => canBeInReleases(one) && (!one.settings.hidden || inRecipe.has(one.id)));
    const makes = (id: string, file: Replaced) => {
        const found = listed.find((one) => one.id === id);
        return found !== undefined && canMake(found.definition, file);
    };
    const makerOf = (all: Makers, file: Replaced) => (makes(all[file] ?? PRISM, file) ? all[file]! : PRISM);
    const setMaker = (file: Replaced, maker: string) => setMakers((all) => {
        const next = { ...all, [file]: maker };
        if (file !== "gerbers") return next;
        const before = makerOf(all, "gerbers");
        for (const other of FOLLOW_GERBERS) {
            if (makerOf(all, other) === before) next[other] = makes(maker, other) ? maker : PRISM;
        }
        return next;
    });
    const files = RELEASE_FILES.flatMap((file) => {
        const able = listed.filter(({ definition }) => canMake(definition, file));
        if (able.length === 0) return [];
        return [{
            file,
            label: REPLACES[file],
            maker: makerOf(makers, file),
            options: [{ value: PRISM, label: "Default" }, ...able.map(({ id, definition }) => ({ value: id, label: definition.name }))],
            choose: (maker: string) => setMaker(file, maker),
        }];
    });
    const rows = listed.map((workflow) => {
        const { id, definition, settings } = workflow;
        const { included: wanted = false, options, turnedOff = new Set<string>(), variants: own } = picked[id] ?? {};
        const choosing = { options: { ...settings.options, ...options }, turnedOff, variants: own ?? new Set([""]) };
        const chosen = runChoices(definition, choosing, (change) => pick(id, change));
        const makes = files.flatMap(({ file, maker }) => (maker === id ? [file] : []));
        const addsMore = doesMore(workflow);
        const included = addsMore && wanted;
        return {
            workflow, makes, addsMore, included,
            chosen: included && own ? chosen : { ...chosen, byVariant: false, ready: true },
            /** Whether it runs for the variant of the release, or null when that makes no difference. The release's own files always do. */
            sameVariant: included && chosen.byVariant ? !own : null,
            setSameVariant: (same: boolean) => pick(id, { variants: same ? undefined : new Set([""]) }),
            include: (next: boolean) => pick(id, { included: next }),
            request: {
                workflow: id,
                // The others follow the project's options, also when those change.
                options: Object.fromEntries(Object.entries(chosen.values).filter(([key, value]) => value !== projectValue(workflow, key))),
                turned_off: chosen.choices.turned_off,
                // No variants means the release's, whichever it is in the end.
                variants: own && included ? chosen.choices.variants : [],
                makes,
                more_files: included,
            } satisfies CandidateWorkflow,
        };
    });
    const used = rows.filter(({ included, makes }) => included || makes.length > 0);
    return {
        files, rows,
        /** The workflow that makes the BOM, with its own columns, or none for Prism's. */
        bomFrom: rows.find(({ makes }) => makes.includes("bom"))?.workflow.definition.name ?? "",
        ready: used.every(({ chosen }) => chosen.ready),
        request: used.map(({ request }) => request),
    };
}

export type RecipeWorkflows = ReturnType<typeof useRecipeWorkflows>;

const projectValue = ({ definition, settings }: Workflow, key: string): OptionValue =>
    settings.options[key] ?? definition.options[key].default;

const startOf = ({ options, turned_off: off, variants, more_files: included }: CandidateWorkflow): Picked => ({
    included, options, turnedOff: new Set(off), variants: variants.length > 0 ? new Set(variants) : undefined,
});
