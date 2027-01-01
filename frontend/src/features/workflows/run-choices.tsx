import { useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";

import { LoadError } from "@/components/ui/load-error";
import { useServerState } from "@/lib/server-state";

import { listVariants } from "./api";
import { changedValues, CheckField, OptionFields, optionValues } from "./option-fields";
import type { OptionValue, RunChoices, WorkflowDefinition, WorkflowStep } from "./types";

/** Whether a workflow leaves something to choose before it runs. */
export function hasChoices(definition: WorkflowDefinition): boolean {
    return Object.keys(definition.options).length > 0
        || definition.steps.some((step) => step.optional || step.runs === "variant");
}

export interface Choosing {
    options: Record<string, OptionValue>;
    variants: ReadonlySet<string>;
    turnedOff: ReadonlySet<string>;
}

type Chosen = ReturnType<typeof runChoices>;

/** What was chosen for a run of `definition`, which may change meanwhile. */
export function useRunChoices(definition: WorkflowDefinition, start: Record<string, OptionValue>): Chosen {
    const [choosing, setChoosing] = useState<Choosing>(() => ({ options: start, variants: new Set([""]), turnedOff: new Set() }));
    return runChoices(definition, choosing, (change) => setChoosing((current) => ({ ...current, ...change })));
}

/** The same, for a parent that keeps what was chosen. */
export function runChoices(definition: WorkflowDefinition, choosing: Choosing, onChange: (change: Partial<Choosing>) => void) {
    const { options, variants, turnedOff } = choosing;
    const isOff = (step: WorkflowStep) => step.optional && turnedOff.has(step.id);
    const off = definition.steps.flatMap((step) => (isOff(step) ? [step.id] : []));
    const byVariant = definition.steps.some((step) => step.runs === "variant" && !isOff(step));
    const values = optionValues(definition, options);
    const choices: RunChoices = { options: values, variants: byVariant ? [...variants] : [], turned_off: off };
    return {
        choices, values, variants, turnedOff, byVariant,
        setVariants: (next: ReadonlySet<string>) => onChange({ variants: next }),
        setTurnedOff: (next: ReadonlySet<string>) => onChange({ turnedOff: next }),
        // Only what differs is kept, so a new default reaches the others.
        setOptions: (next: Record<string, OptionValue>) => onChange({ options: changedValues(definition, next) }),
        ready: !byVariant || variants.size > 0,
    };
}

/** The options, the variants and the steps to leave out. */
export function RunChoicesFields({ projectId, commit, definition, chosen, variants: known }: {
    projectId: string;
    /** Where the variants are read. Without it, the latest commit of the checkout. */
    commit?: string;
    definition: WorkflowDefinition;
    chosen: Chosen;
    /** The names to choose from, if already read. */
    variants?: readonly string[];
}) {
    const { values, setOptions, variants, setVariants, turnedOff, setTurnedOff, byVariant } = chosen;
    const optional = definition.steps.filter((step) => step.optional);
    return (
        <>
            <OptionFields definition={definition} values={values} onChange={setOptions} />
            {optional.length > 0 && (
                <Choices label="Steps">
                    {optional.map((step) => (
                        <CheckField
                            key={step.id}
                            label={step.name}
                            checked={!turnedOff.has(step.id)}
                            onChange={() => setTurnedOff(toggled(turnedOff, step.id))}
                        />
                    ))}
                </Choices>
            )}
            {byVariant && <Variants projectId={projectId} commit={commit} known={known} chosen={variants} onChange={setVariants} />}
        </>
    );
}

function toggled(chosen: ReadonlySet<string>, item: string): ReadonlySet<string> {
    const next = new Set(chosen);
    if (!next.delete(item)) next.add(item);
    return next;
}

function Choices({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div role="group" aria-label={label} className="grid gap-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <div className="flex flex-wrap gap-x-5 gap-y-3">{children}</div>
        </div>
    );
}

/** The variants to run for. */
function Variants({ projectId, commit, known, chosen, onChange }: {
    projectId: string;
    commit?: string;
    known?: readonly string[];
    chosen: ReadonlySet<string>;
    onChange: (names: ReadonlySet<string>) => void;
}) {
    const { data, error, loading, refresh } = useServerState(
        known ? null : ["project", projectId, "workflow-variants", commit ?? ""], (signal) => listVariants(projectId, commit, signal),
    );
    return (
        <>
            <Choices label="Variants">
                {["", ...(known ?? data ?? [])].map((name) => (
                    <CheckField
                        key={name}
                        label={name || "Default"}
                        checked={chosen.has(name)}
                        onChange={() => onChange(toggled(chosen, name))}
                    />
                ))}
                {!known && loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading variants" />}
            </Choices>
            {error && <LoadError error={error.message} onRetry={() => void refresh()} />}
        </>
    );
}
