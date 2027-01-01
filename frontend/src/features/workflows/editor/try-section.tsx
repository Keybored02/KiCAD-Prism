import { useState } from "react";
import { Play } from "lucide-react";

import { Button } from "@/components/ui/button";
import { OptionSelect } from "@/components/ui/option-select";
import { CheckField } from "../option-fields";
import { RunChoicesFields, useRunChoices } from "../run-choices";
import { CommitSelect, readAt, type RunOn } from "../run-on";
import type { OptionValue, WorkflowDefinition, WorkflowTrial } from "../types";
import { Field } from "./field";
import { Section } from "./section";

/** Runs the workflow as it is in the editor, on one commit. Nothing is committed. */
export function TrySection({ projectId, on, definition, startWith, busy, onTry }: {
    projectId: string;
    /** What the Workflows page runs on, to start from. */
    on: RunOn;
    definition: WorkflowDefinition;
    /** The project's own option values. */
    startWith: Record<string, OptionValue>;
    busy: boolean;
    onTry: (trial: Omit<WorkflowTrial, "definition">) => void;
}) {
    const [picked, setPicked] = useState<string | null | undefined>(undefined);
    const [until, setUntil] = useState("");
    const [twice, setTwice] = useState(false);
    const chosen = useRunChoices(definition, startWith);
    // Until someone picks one here, it is the page's.
    const chosenOn = picked === undefined ? on : { ...on, commit: picked };
    const { steps } = definition;
    // The step may have been renamed or removed since it was chosen.
    const last = steps.some((step) => step.id === until) ? until : "";

    return (
        <Section title="Try">
            <form
                aria-label="Try"
                className="grid gap-4"
                onSubmit={(event) => { event.preventDefault(); onTry({ ...chosen.choices, commit: readAt(chosenOn) ?? "HEAD", until: last, twice }); }}
            >
                <Field label="Commit">
                    {({ id }) => <CommitSelect projectId={projectId} id={id} className="w-full" on={chosenOn} onChange={setPicked} />}
                </Field>
                <RunChoicesFields projectId={projectId} commit={readAt(chosenOn)} definition={definition} chosen={chosen} />
                {steps.length > 1 && (
                    <Field label="Stop after">
                        {({ id }) => (
                            <OptionSelect
                                id={id}
                                className="w-full"
                                value={last}
                                options={[
                                    { value: "", label: "The last step" },
                                    ...steps.slice(0, -1).map((step, index) => ({ value: step.id, label: `${index + 1} ${step.name}` })),
                                ]}
                                onChange={setUntil}
                            />
                        )}
                    </Field>
                )}
                <CheckField label="Run twice and compare the files" checked={twice} onChange={setTwice} />
                <Button type="submit" variant="outline" disabled={busy || !chosen.ready}>
                    <Play />
                    Try workflow
                </Button>
            </form>
        </Section>
    );
}
