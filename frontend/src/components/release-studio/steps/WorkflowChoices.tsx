import type { Ref } from "react";
import { useSearchParams } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { LoadError } from "@/components/ui/load-error";
import { CheckField } from "@/features/workflows/option-fields";
import { hasChoices, RunChoicesFields } from "@/features/workflows/run-choices";

import type { ReleaseWorkflows } from "../use-release-workflows";

/** The project's workflows, to include in the release. They are written on the Workflows page. */
export function WorkflowChoices({ workflows, disabled, formRef }: {
    workflows: ReleaseWorkflows;
    disabled: boolean;
    /** To check the options before the build starts. */
    formRef: Ref<HTMLFormElement>;
}) {
    const [searchParams, setSearchParams] = useSearchParams();
    const { projectId, rows, variants, error, refresh } = workflows;
    if (rows.length === 0 && !error) return null;
    const openWorkflows = () => {
        const next = new URLSearchParams(searchParams);
        next.set("section", "workflows");
        setSearchParams(next);
    };
    return (
        <form ref={formRef} aria-label="Workflows" className="space-y-2" onSubmit={(event) => event.preventDefault()}>
            <div className="flex min-h-7 items-center justify-between gap-2">
                <Label asChild><span>Workflows</span></Label>
                <Button type="button" size="sm" variant="ghost" onClick={openWorkflows}>Edit in Workflows</Button>
            </div>
            {error && <LoadError error={error.message} onRetry={() => void refresh()} />}
            {rows.length > 0 && (
                <fieldset disabled={disabled} className="divide-y rounded-md border">
                    {rows.map(({ workflow: { id, definition }, included, chosen, include }) => (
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
            )}
        </form>
    );
}
