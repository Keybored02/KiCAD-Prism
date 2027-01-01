import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";

import { RunChoicesFields, useRunChoices } from "./run-choices";
import type { RunChoices, Workflow } from "./types";

/** What a workflow asks before it runs: its options, the variants and the steps to leave out. */
export function RunForm({ projectId, commit, workflow, onRun, onCancel }: {
    projectId: string;
    /** The one it runs on, unless it is the checkout's latest. */
    commit?: string;
    workflow: Workflow;
    onRun: (choices: RunChoices) => void;
    onCancel: () => void;
}) {
    const { definition, settings } = workflow;
    const chosen = useRunChoices(definition, settings.options);

    return (
        <form
            aria-label={definition.name}
            className="grid gap-5 rounded-md border p-4"
            onSubmit={(event) => { event.preventDefault(); onRun(chosen.choices); }}
        >
            <Heading level="group">{definition.name}</Heading>
            <RunChoicesFields projectId={projectId} commit={commit} definition={definition} chosen={chosen} />
            <div className="flex gap-2">
                <Button type="submit" disabled={!chosen.ready}>Run</Button>
                <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
            </div>
        </form>
    );
}
