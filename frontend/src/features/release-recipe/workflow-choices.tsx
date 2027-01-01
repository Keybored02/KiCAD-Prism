import type { ReactNode } from "react";

import { Heading } from "@/components/ui/heading";
import { HelpHint } from "@/components/ui/help-hint";
import { Label } from "@/components/ui/label";
import { OptionSelect } from "@/components/ui/option-select";
import { CheckField } from "@/features/workflows/option-fields";
import { hasChoices } from "@/features/workflows/run-choices";
import type { WorkflowDefinition } from "@/features/workflows/types";

import type { RecipeWorkflows } from "./use-recipe-workflows";
import { WorkflowOptions } from "./workflow-options";

/** Who makes each file of the release, and the workflows that add more. */
export function WorkflowChoices({ projectId, workflows, disabled, children }: {
    projectId: string;
    workflows: RecipeWorkflows;
    disabled: boolean;
    /** What else decides the files Prism makes. */
    children: ReactNode;
}) {
    const { files, rows } = workflows;
    const more = rows.filter(({ addsMore }) => addsMore);
    // A workflow runs once in a release, so its options are the same ones in both places.
    const makers = rows.filter(({ makes, workflow: { definition } }) => makes.length > 0 && hasOwnChoices(definition));
    return (
        <>
            <section aria-label="Files" className="space-y-3">
                <div className="flex items-center gap-1.5">
                    <Heading level="group">Files</Heading>
                    {files.length > 0 && (
                        <HelpHint label="Who makes these files">
                            Prism exports the files marked Default. To use a workflow here, set In a release on one of its steps.
                        </HelpHint>
                    )}
                </div>
                {files.length > 0 && (
                    <fieldset disabled={disabled} className="grid gap-3 sm:grid-cols-2">
                        {files.map(({ file, label, maker, options, choose }) => (
                            <div key={file} className="space-y-2">
                                <Label htmlFor={`rs-maker-${file}`}>{label}</Label>
                                <OptionSelect id={`rs-maker-${file}`} className="w-full" value={maker} options={options} disabled={disabled} onChange={choose} />
                            </div>
                        ))}
                    </fieldset>
                )}
                {makers.length > 0 && (
                    <div className="divide-y rounded-md border">
                        {makers.map((row) => (
                            <WorkflowOptions
                                key={row.workflow.id} projectId={projectId} row={row} disabled={disabled}
                                title={`${row.workflow.definition.name} options`}
                            />
                        ))}
                    </div>
                )}
                {children}
            </section>
            {more.length > 0 && (
                <section aria-label="Additional files" className="space-y-3">
                    <Heading level="group">Additional files</Heading>
                    <div className="divide-y rounded-md border">
                        {more.map((row) => {
                            const { workflow: { id, definition }, included, include } = row;
                            return (
                                <div key={id}>
                                    <fieldset disabled={disabled} className="p-3">
                                        <CheckField label={definition.name} checked={included} onChange={include} />
                                        {definition.description && (
                                            <p className="mt-1 pl-6 text-xs text-muted-foreground">{definition.description}</p>
                                        )}
                                    </fieldset>
                                    {included && hasChoices(definition) && (
                                        <WorkflowOptions
                                            projectId={projectId} row={row} variants disabled={disabled} className="pl-9"
                                            title="Options"
                                        />
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </section>
            )}
        </>
    );
}

const hasOwnChoices = ({ options, steps }: WorkflowDefinition) =>
    Object.keys(options).length > 0 || steps.some(({ optional }) => optional);
