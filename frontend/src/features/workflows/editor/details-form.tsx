import type { ReactNode } from "react";

import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";

import type { WorkflowDefinition } from "../types";
import type { Problem } from "./draft";
import { Field } from "./field";
import { IconPicker } from "./icon-picker";

export function DetailsForm({ definition, readOnly, problem, startFrom, onChange }: {
    definition: WorkflowDefinition;
    readOnly: boolean;
    problem: Problem | null;
    /** What a new workflow begins with. */
    startFrom?: ReactNode;
    onChange: (fields: Partial<WorkflowDefinition>) => void;
}) {
    return (
        <fieldset disabled={readOnly} aria-label="Details" className="grid min-w-0 gap-5">
            <Heading level="section" className="flex h-8 items-center">Details</Heading>
            {startFrom}
            <Field label="Name" error={problem?.field === "name" ? problem.message : undefined}>
                {(control) => (
                    <div className="flex gap-2">
                        <IconPicker definition={definition} onChange={(icon) => onChange({ icon })} />
                        <Input {...control} maxLength={120} value={definition.name} onChange={(event) => onChange({ name: event.target.value })} />
                    </div>
                )}
            </Field>
            <Field label="Description">
                {(control) => (
                    <Input {...control} maxLength={2000} value={definition.description} onChange={(event) => onChange({ description: event.target.value })} />
                )}
            </Field>
        </fieldset>
    );
}
