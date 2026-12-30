import type { Ref } from "react";
import { useSearchParams } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { LoadError } from "@/components/ui/load-error";
import { OptionSelect } from "@/components/ui/option-select";
import { CheckField } from "@/features/workflows/option-fields";
import { hasChoices, RunChoicesFields } from "@/features/workflows/run-choices";
import type { WorkflowDefinition } from "@/features/workflows/types";

import type { ReleaseWorkflows } from "../use-release-workflows";

/** Who makes each file of the release, and the workflows that add more. They are written on the Workflows page. */
export function WorkflowChoices({ workflows, disabled, formRef }: {
    workflows: ReleaseWorkflows;
    disabled: boolean;
    /** To check the options before the build starts. */
    formRef: Ref<HTMLFormElement>;
}) {
    const [searchParams, setSearchParams] = useSearchParams();
    const { projectId, files, rows, variants, error, refresh } = workflows;
    const more = rows.filter(({ addsMore }) => addsMore);
    // Its options are here only when it has no row of its own below.
    const makers = rows.filter(({ makes, included, workflow: { definition } }) => makes.length > 0 && !included && hasOwnChoices(definition));
    if (files.length === 0 && more.length === 0 && !error) return null;
    const openWorkflows = () => {
        const next = new URLSearchParams(searchParams);
        next.set("section", "workflows");
        setSearchParams(next);
    };
    return (
        <form ref={formRef} aria-label="Workflows" className="space-y-5" onSubmit={(event) => event.preventDefault()}>
            <div className="space-y-2">
                <div className="flex min-h-7 items-center justify-between gap-2">
                    <Label asChild><span>Who makes each file</span></Label>
                    <Button type="button" size="sm" variant="ghost" onClick={openWorkflows}>Edit in Workflows</Button>
                </div>
                {error && <LoadError error={error.message} onRetry={() => void refresh()} />}
                {files.length > 0 && (
                    <fieldset disabled={disabled} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        {files.map(({ file, label, maker, options, choose }) => (
                            <div key={file} className="space-y-2">
                                <Label htmlFor={`rs-maker-${file}`}>{label}</Label>
                                <OptionSelect id={`rs-maker-${file}`} className="w-full" value={maker} options={options} disabled={disabled} onChange={choose} />
                            </div>
                        ))}
                    </fieldset>
                )}
                {makers.length > 0 && (
                    <fieldset disabled={disabled} className="divide-y rounded-md border">
                        {makers.map(({ workflow: { id, definition }, chosen }) => (
                            <div key={id} className="grid gap-4 p-3">
                                <p className="text-sm">{definition.name}</p>
                                <RunChoicesFields projectId={projectId} definition={definition} chosen={chosen} variants={variants} />
                            </div>
                        ))}
                    </fieldset>
                )}
            </div>
            {more.length > 0 && (
                <div className="space-y-2">
                    <Label asChild><span>More files</span></Label>
                    <fieldset disabled={disabled} className="divide-y rounded-md border">
                        {more.map(({ workflow: { id, definition }, included, chosen, include }) => (
                            <div key={id} className="p-3">
                                <CheckField label={definition.name} checked={included} onChange={include} />
                                {definition.description && (
                                    <p className="mt-1 pl-6 text-xs text-muted-foreground">{definition.description}</p>
                                )}
                                {included && hasChoices(definition) && (
                                    <div className="mt-4 grid gap-4 pl-6">
                                        <RunChoicesFields projectId={projectId} definition={definition} chosen={chosen} variants={variants} />
                                    </div>
                                )}
                            </div>
                        ))}
                    </fieldset>
                </div>
            )}
        </form>
    );
}

const hasOwnChoices = ({ options, steps }: WorkflowDefinition) =>
    Object.keys(options).length > 0 || steps.some(({ optional }) => optional);
