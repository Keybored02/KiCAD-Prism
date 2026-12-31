import { ArrowDown, ArrowUp, Trash2, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { OptionSelect } from "@/components/ui/option-select";

import { CheckField } from "../option-fields";
import type { WorkflowDefinition, WorkflowDestination } from "../types";
import { CommandField } from "./command-field";
import { changeStep, destinationOf, moveStep, removeStep, renameStep, withDestination, type Problem } from "./draft";
import { Field } from "./field";
import { KeepFields } from "./keep-fields";

const RUNS = [{ value: "once", label: "Once" }, { value: "variant", label: "For each variant" }];
const STARTS_IN = [{ value: "", label: "An empty folder" }, { value: "project", label: "A copy of the project" }];

export function StepForm({ definition, index, destinations, readOnly, problem, onChange, onSeparateSteps }: {
    definition: WorkflowDefinition;
    index: number;
    /** What the project's jobset can write. */
    destinations: readonly WorkflowDestination[];
    readOnly: boolean;
    problem: Problem | null;
    /** The changed workflow, and the step to show if it isn't this one. */
    onChange: (definition: WorkflowDefinition, selected?: number) => void;
    /** Replaces the jobset with a step for each file. Only Prism's own workflows know those steps. */
    onSeparateSteps?: () => void;
}) {
    const step = definition.steps[index];
    const last = definition.steps.length - 1;
    const change = (fields: Partial<typeof step>) => onChange(changeStep(definition, index, fields));
    const move = (to: number) => onChange(moveStep(definition, index, to), to);
    const errorOf = (field: string) => (problem?.step === step.id && problem.field === field ? problem.message : undefined);
    const destination = destinationOf(step.command);

    return (
        <>
            <div className="flex h-8 items-center gap-1">
                <Heading level="section" className="flex-1">Step {index + 1}</Heading>
                {!readOnly && last > 0 && (
                    <>
                        <IconButton label="Move up" icon={ArrowUp} disabled={index === 0} onClick={() => move(index - 1)} />
                        <IconButton label="Move down" icon={ArrowDown} disabled={index === last} onClick={() => move(index + 1)} />
                        <IconButton label="Remove step" icon={Trash2} onClick={() => onChange(removeStep(definition, index), Math.max(0, index - 1))} />
                    </>
                )}
            </div>
            <Field label="Name" error={errorOf("name")}>
                {(control) => (
                    <Input {...control} maxLength={120} value={step.name} onChange={(event) => onChange(renameStep(definition, index, event.target.value))} />
                )}
            </Field>
            {destination && destinations.length > 0 && (
                <Field label="Jobset destination">
                    {({ id }) => (
                        <OptionSelect
                            id={id}
                            className="w-full"
                            value={destination}
                            placeholder="Not in this jobset"
                            options={destinations.map((item) => ({ value: item.id, label: item.name }))}
                            onChange={(value) => {
                                const chosen = destinations.find((item) => item.id === value);
                                if (chosen) change(withDestination(step, chosen));
                            }}
                        />
                    )}
                </Field>
            )}
            {onSeparateSteps && (
                <div className="flex flex-wrap items-center gap-3">
                    <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                        Separate steps use Prism's settings, so their files can differ from the jobset's.
                    </p>
                    <Button type="button" size="sm" variant="outline" onClick={onSeparateSteps}>Use separate steps</Button>
                </div>
            )}
            <CommandField
                definition={definition}
                index={index}
                hasJobset={destinations.length > 0}
                readOnly={readOnly}
                error={errorOf("command")}
                onChange={(command) => change({ command })}
            />
            <KeepFields keep={step.keep} readOnly={readOnly} error={errorOf("keep")} onChange={(keep) => change({ keep })} />
            <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] items-end gap-3">
                <Field label="Runs">
                    {({ id }) => (
                        <OptionSelect
                            id={id} className="w-full" value={step.runs} options={RUNS}
                            onChange={(value) => change({ runs: value === "variant" ? "variant" : "once" })}
                        />
                    )}
                </Field>
                <Field label="Starts in">
                    {({ id }) => (
                        <OptionSelect
                            id={id} className="w-full" value={step.in_project ? "project" : ""} options={STARTS_IN}
                            onChange={(value) => change({ in_project: value === "project" })}
                        />
                    )}
                </Field>
                <Field label="Time limit, seconds" error={errorOf("timeout")}>
                    {(control) => (
                        <Input
                            {...control}
                            type="number"
                            min={1}
                            max={3600}
                            value={step.timeout_seconds || ""}
                            onChange={(event) => change({ timeout_seconds: Number(event.target.value) })}
                        />
                    )}
                </Field>
            </div>
            <CheckField label="Can be turned off for a run" checked={step.optional} onChange={(optional) => change({ optional })} />
        </>
    );
}

function IconButton({ label, icon: Icon, ...props }: { label: string; icon: LucideIcon; disabled?: boolean; onClick: () => void }) {
    return (
        <Button type="button" size="icon-sm" variant="ghost" aria-label={label} title={label} {...props}>
            <Icon />
        </Button>
    );
}
