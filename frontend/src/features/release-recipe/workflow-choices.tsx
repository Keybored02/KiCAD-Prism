import type { ReactNode } from "react";

import { Heading } from "@/components/ui/heading";
import { HelpHint } from "@/components/ui/help-hint";
import { Label } from "@/components/ui/label";
import { OptionSelect } from "@/components/ui/option-select";
import { CheckField } from "@/features/workflows/option-fields";
import { releaseFiles } from "@/features/workflows/in-release";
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
                    {files.length > 0 && <MakersHelp jobset={rows.find(({ workflow: { id } }) => id === "manufacturing")?.workflow.definition.name} />}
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
                                title={`${row.workflow.definition.name} options`} note={releaseFiles(row.makes)}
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
                                            title="Options" note={row.makes.length > 0 && hasOwnChoices(definition) ? "Same as under Files" : ""}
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

/** What each choice of the menus does. `jobset` is the name of the workflow that runs the project's jobset. */
function MakersHelp({ jobset }: { jobset?: string }) {
    return (
        <HelpHint label="Who makes these files">
            <dl className="grid gap-2 [&_dt]:font-medium">
                <div>
                    <dt>Default</dt>
                    <dd>Prism's export, with Prism's settings.</dd>
                </div>
                {jobset && (
                    <div>
                        <dt>{jobset}</dt>
                        <dd>The same files as on the Workflows page, with the settings of the project's jobset.</dd>
                    </div>
                )}
                <div>
                    <dt>Your workflows</dt>
                    <dd>Listed if a step has Gerbers, Drill files, BOM or Positions under In a release.</dd>
                </div>
            </dl>
        </HelpHint>
    );
}

const hasOwnChoices = ({ options, steps }: WorkflowDefinition) =>
    Object.keys(options).length > 0 || steps.some(({ optional }) => optional);
