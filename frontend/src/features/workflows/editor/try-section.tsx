import { useState } from "react";
import { Play } from "lucide-react";

import { listProjectCommits } from "@/components/release-studio/api";
import { Button } from "@/components/ui/button";
import { OptionSelect } from "@/components/ui/option-select";
import { useServerState } from "@/lib/server-state";

import { CheckField } from "../option-fields";
import { RunChoicesFields, useRunChoices } from "../run-choices";
import type { OptionValue, WorkflowDefinition, WorkflowTrial } from "../types";
import { Field } from "./field";
import { Section } from "./section";

const LATEST = "HEAD";

/** Runs the workflow as it is in the editor, on one commit. Nothing is committed. */
export function TrySection({ projectId, definition, startWith, busy, onTry }: {
    projectId: string;
    definition: WorkflowDefinition;
    /** The project's own option values. */
    startWith: Record<string, OptionValue>;
    busy: boolean;
    onTry: (trial: Omit<WorkflowTrial, "definition">) => void;
}) {
    const [commit, setCommit] = useState(LATEST);
    const [until, setUntil] = useState("");
    const [twice, setTwice] = useState(false);
    const chosen = useRunChoices(definition, startWith);
    const commits = useServerState(["project", projectId, "workflow-commits"], () => listProjectCommits(projectId));
    const { steps } = definition;
    // The step may have been renamed or removed since it was chosen.
    const last = steps.some((step) => step.id === until) ? until : "";

    return (
        <Section title="Try">
            <form
                aria-label="Try"
                className="grid gap-4"
                onSubmit={(event) => { event.preventDefault(); onTry({ ...chosen.choices, commit, until: last, twice }); }}
            >
                <Field label="Commit">
                    {({ id }) => (
                        <OptionSelect
                            id={id}
                            className="w-full"
                            value={commit}
                            options={[
                                { value: LATEST, label: "Latest" },
                                ...(commits.data ?? []).slice(0, 100).map((item) => ({ value: item.full_hash, label: `${item.hash} ${item.message}` })),
                            ]}
                            onChange={setCommit}
                        />
                    )}
                </Field>
                <RunChoicesFields projectId={projectId} definition={definition} chosen={chosen} />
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
