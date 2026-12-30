import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { OptionSelect } from "@/components/ui/option-select";

import type { WorkflowDefinition } from "../types";
import type { Problem } from "./draft";
import { Field } from "./field";
import { choicesOf, keyOf, SAVE_TO } from "./labels";

export function DetailsForm({ definition, problem, onChange }: {
    definition: WorkflowDefinition;
    problem: Problem | null;
    onChange: (fields: Partial<WorkflowDefinition>) => void;
}) {
    return (
        <>
            <Heading level="group" className="flex h-8 items-center">Details</Heading>
            <Field label="Name" error={problem?.field === "name" ? problem.message : undefined}>
                {(control) => (
                    <Input {...control} maxLength={120} value={definition.name} onChange={(event) => onChange({ name: event.target.value })} />
                )}
            </Field>
            <Field label="Description">
                {(control) => (
                    <Input {...control} maxLength={2000} value={definition.description} onChange={(event) => onChange({ description: event.target.value })} />
                )}
            </Field>
            <Field label="Save to">
                {({ id }) => (
                    <OptionSelect
                        id={id}
                        className="w-full"
                        value={definition.save_to}
                        options={choicesOf(SAVE_TO)}
                        onChange={(value) => onChange({ save_to: keyOf(SAVE_TO, value) })}
                    />
                )}
            </Field>
        </>
    );
}
