import { Heading } from "@/components/ui/heading";
import { OptionSelect } from "@/components/ui/option-select";

import { afterRun, afterRunLabels, isOwn, type AfterRun } from "../after-run";
import { canBeInReleases } from "../in-release";
import { changedValues, CheckField, OptionFields, optionValues } from "../option-fields";
import type { SaveTo, Workflow, WorkflowDefinition, WorkflowSettings } from "../types";
import { Field } from "./field";
import { choicesOf, keyOf } from "./labels";

/** How this project uses the workflow. Whoever runs it can change this, also when its steps are someone else's. */
export function ProjectChoices({ workflow, definition, settings, folders, disabled, onAfterRun, onChange }: {
    workflow: Workflow | null;
    definition: WorkflowDefinition;
    settings: WorkflowSettings;
    folders: Record<SaveTo, string>;
    disabled: boolean;
    onAfterRun: (chosen: AfterRun) => void;
    onChange: (settings: WorkflowSettings) => void;
}) {
    const labels = afterRunLabels(folders);
    return (
        <fieldset disabled={disabled} aria-label="In this project" className="grid min-w-0 gap-5 border-t pt-5">
            <Heading level="group">In this project</Heading>
            <Field label="After a run">
                {({ id }) => (
                    <OptionSelect
                        id={id} className="w-full" value={afterRun(definition, settings)} options={choicesOf(labels)}
                        onChange={(value) => onAfterRun(keyOf(labels, value))}
                    />
                )}
            </Field>
            {/* The options of the project's own workflow start as the workflow says. */}
            {!isOwn(workflow) && (
                <OptionFields
                    definition={definition} values={optionValues(definition, settings.options)}
                    onChange={(values) => onChange({ ...settings, options: changedValues(definition, values) })}
                />
            )}
            {(!workflow || canBeInReleases(workflow)) && (
                <CheckField
                    label="Include in new releases" checked={settings.include_in_releases}
                    onChange={(included) => onChange({ ...settings, include_in_releases: included })}
                />
            )}
        </fieldset>
    );
}
