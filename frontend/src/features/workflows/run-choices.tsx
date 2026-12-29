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

type Chosen = ReturnType<typeof useRunChoices>;

/** What was chosen for a run of `definition`, which may change meanwhile. */
export function useRunChoices(definition: WorkflowDefinition, start: Record<string, OptionValue>) {
    const [options, setOptions] = useState(start);
    const [variants, setVariants] = useState<ReadonlySet<string>>(() => new Set([""]));
    const [turnedOff, setTurnedOff] = useState<ReadonlySet<string>>(() => new Set());
    const isOff = (step: WorkflowStep) => step.optional && turnedOff.has(step.id);
    const off = definition.steps.flatMap((step) => (isOff(step) ? [step.id] : []));
    const byVariant = definition.steps.some((step) => step.runs === "variant" && !isOff(step));
    const values = optionValues(definition, options);
    const choices: RunChoices = { options: values, variants: byVariant ? [...variants] : [], turned_off: off };
    return {
        choices, values, variants, setVariants, turnedOff, setTurnedOff, byVariant,
        // Only what differs is kept, so a new default reaches the others.
        setOptions: (next: Record<string, OptionValue>) => setOptions(changedValues(definition, next)),
        ready: !byVariant || variants.size > 0,
    };
}

/** The options, the variants and the steps to leave out. */
export function RunChoicesFields({ projectId, definition, chosen }: {
    projectId: string;
    definition: WorkflowDefinition;
    chosen: Chosen;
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
                            onChange={() => setTurnedOff((off) => toggled(off, step.id))}
                        />
                    ))}
                </Choices>
            )}
            {byVariant && <Variants projectId={projectId} chosen={variants} onChange={setVariants} />}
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

function Variants({ projectId, chosen, onChange }: {
    projectId: string;
    chosen: ReadonlySet<string>;
    onChange: (names: ReadonlySet<string>) => void;
}) {
    const { data, error, loading, refresh } = useServerState(
        ["project", projectId, "workflow-variants"], (signal) => listVariants(projectId, signal),
    );
    return (
        <>
            <Choices label="Variants">
                {["", ...(data ?? [])].map((name) => (
                    <CheckField
                        key={name}
                        label={name || "Default"}
                        checked={chosen.has(name)}
                        onChange={() => onChange(toggled(chosen, name))}
                    />
                ))}
                {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading variants" />}
            </Choices>
            {error && <LoadError error={error.message} onRetry={() => void refresh()} />}
        </>
    );
}
