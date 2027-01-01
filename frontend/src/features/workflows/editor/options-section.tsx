import { useState } from "react";
import { Pencil, Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";

import type { WorkflowDefinition } from "../types";
import { changeOption, freeId, type Problem } from "./draft";
import { FieldError } from "./field";
import { OptionDialog } from "./option-dialog";
import { Section } from "./section";

/** What the workflow lets whoever runs it choose. A command reads one as `{option.key}`. */
export function OptionsSection({ definition, readOnly, problem, onChange }: {
    definition: WorkflowDefinition;
    readOnly: boolean;
    problem: Problem | null;
    onChange: (definition: WorkflowDefinition) => void;
}) {
    // The key of the option in the dialog, or "" for a new one.
    const [open, setOpen] = useState<string | null>(null);
    const keys = Object.keys(definition.options);
    return (
        <Section
            title="Options"
            action={!readOnly && keys.length < 30 && (
                <Button type="button" size="sm" variant="ghost" aria-label="Add option" onClick={() => setOpen("")}>
                    <Plus />
                    Add
                </Button>
            )}
        >
            {keys.length > 0 && (
                <ul className="grid gap-px">
                    {keys.map((key) => (
                        <li key={key} className="flex min-h-8 items-center gap-1 text-sm">
                            <span className="min-w-0 flex-1 truncate" title={`{option.${key}}`}>{definition.options[key].label}</span>
                            {!readOnly && (
                                <>
                                    <Button
                                        type="button" size="icon-sm" variant="ghost" title="Edit"
                                        aria-label={`Edit ${definition.options[key].label}`} onClick={() => setOpen(key)}
                                    >
                                        <Pencil />
                                    </Button>
                                    <Button
                                        type="button" size="icon-sm" variant="ghost" title="Remove"
                                        aria-label={`Remove ${definition.options[key].label}`} onClick={() => onChange(changeOption(definition, key, null))}
                                    >
                                        <X />
                                    </Button>
                                </>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            <FieldError message={problem?.option ? problem.message : undefined} />
            {open !== null && (
                <OptionDialog
                    option={definition.options[open] ?? null}
                    onSave={(option) => {
                        onChange(changeOption(definition, open || freeId(option.label, keys, "option"), option));
                        setOpen(null);
                    }}
                    onClose={() => setOpen(null)}
                />
            )}
        </Section>
    );
}
