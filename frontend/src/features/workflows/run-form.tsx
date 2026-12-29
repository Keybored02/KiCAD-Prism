import { useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { LoadError } from "@/components/ui/load-error";
import { useServerState } from "@/lib/server-state";

import { listVariants } from "./api";
import { CheckField, OptionFields, optionValues } from "./option-fields";
import type { RunChoices, Workflow } from "./types";

/** Whether a workflow leaves something to choose before it runs. */
export function hasChoices({ definition }: Workflow): boolean {
    return Object.keys(definition.options).length > 0
        || definition.steps.some((step) => step.optional || step.runs === "variant");
}

/** What a workflow asks before it runs: its options, the variants and the steps to leave out. */
export function RunForm({ projectId, workflow, onRun, onCancel }: {
    projectId: string;
    workflow: Workflow;
    onRun: (choices: RunChoices) => void;
    onCancel: () => void;
}) {
    const { definition, settings } = workflow;
    const [options, setOptions] = useState(() => optionValues(definition, settings.options));
    const [variants, setVariants] = useState<ReadonlySet<string>>(() => new Set([""]));
    const [turnedOff, setTurnedOff] = useState<ReadonlySet<string>>(() => new Set());
    const optional = definition.steps.filter((step) => step.optional);
    const byVariant = definition.steps.some((step) => step.runs === "variant" && !turnedOff.has(step.id));

    return (
        <form
            aria-label={definition.name}
            className="grid gap-5 rounded-md border p-4"
            onSubmit={(event) => {
                event.preventDefault();
                onRun({ options, variants: byVariant ? [...variants] : [], turned_off: [...turnedOff] });
            }}
        >
            <Heading level="group">{definition.name}</Heading>
            <OptionFields definition={definition} values={options} onChange={setOptions} />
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
            <div className="flex gap-2">
                <Button type="submit" disabled={byVariant && variants.size === 0}>Run</Button>
                <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
            </div>
        </form>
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
