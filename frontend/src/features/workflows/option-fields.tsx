import { useId } from "react";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { OptionSelect } from "@/components/ui/option-select";

import type { OptionValue, WorkflowDefinition, WorkflowOption } from "./types";

type Values = Record<string, OptionValue>;

/** Every option of a workflow with the project's value, or the workflow's own. */
export function optionValues(definition: WorkflowDefinition, chosen: Values): Values {
    return Object.fromEntries(
        Object.entries(definition.options).map(([key, option]) => [key, chosen[key] ?? option.default]),
    );
}

/** Only the values that differ from the workflow's, so a later change of the workflow reaches the others. */
export function changedValues(definition: WorkflowDefinition, values: Values): Values {
    return Object.fromEntries(
        Object.entries(values).filter(([key, value]) => definition.options[key]?.default !== value),
    );
}

interface FieldsProps {
    definition: WorkflowDefinition;
    values: Values;
    onChange: (values: Values) => void;
}

export function OptionFields(props: FieldsProps) {
    const { options } = props.definition;
    const keys = Object.keys(options);
    return (
        <>
            <Fields {...props} className="grid gap-4 sm:grid-cols-2" keys={keys.filter((key) => options[key].type !== "switch")} />
            <Fields {...props} className="grid gap-3" keys={keys.filter((key) => options[key].type === "switch")} />
        </>
    );
}

function Fields({ definition, values, onChange, className, keys }: FieldsProps & { className: string; keys: string[] }) {
    if (keys.length === 0) return null;
    return (
        <div className={className}>
            {keys.map((key) => (
                <OptionField
                    key={key}
                    option={definition.options[key]}
                    value={values[key]}
                    onChange={(value) => onChange({ ...values, [key]: value })}
                />
            ))}
        </div>
    );
}

function OptionField({ option, value, onChange }: { option: WorkflowOption; value: OptionValue; onChange: (value: OptionValue) => void }) {
    const id = useId();
    if (option.type === "switch") return <CheckField label={option.label} checked={value === true} onChange={onChange} />;
    return (
        <div className="grid gap-2">
            <Label htmlFor={id}>{option.label}</Label>
            {option.type === "choice" ? (
                <OptionSelect id={id} className="w-full" value={String(value)} options={option.choices} onChange={onChange} />
            ) : option.type === "number" ? (
                <Input
                    id={id}
                    type="number"
                    step="any"
                    required
                    min={option.minimum ?? undefined}
                    max={option.maximum ?? undefined}
                    value={String(value)}
                    onChange={(event) => onChange(event.target.value === "" ? "" : Number(event.target.value))}
                />
            ) : (
                <Input id={id} maxLength={500} value={String(value)} onChange={(event) => onChange(event.target.value)} />
            )}
        </div>
    );
}

export function CheckField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
    const id = useId();
    return (
        <div className="flex items-center gap-2">
            <Checkbox id={id} checked={checked} onCheckedChange={(next) => onChange(next === true)} />
            <Label htmlFor={id} className="text-sm">{label}</Label>
        </div>
    );
}
