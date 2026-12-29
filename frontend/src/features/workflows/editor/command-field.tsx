import { useRef } from "react";

import { Textarea } from "@/components/ui/textarea";

import type { WorkflowDefinition } from "../types";
import { Field } from "./field";
import { InsertMenu } from "./insert-menu";

/** A step's command, as it would be typed in a terminal. */
export function CommandField({ definition, index, hasJobset, readOnly, error, onChange }: {
    definition: WorkflowDefinition;
    index: number;
    hasJobset: boolean;
    readOnly: boolean;
    error?: string;
    onChange: (command: string) => void;
}) {
    const input = useRef<HTMLTextAreaElement>(null);
    const caret = useRef<number | null>(null);
    const { command } = definition.steps[index];

    const insert = (placeholder: string) => {
        const [start, end] = [input.current?.selectionStart ?? command.length, input.current?.selectionEnd ?? command.length];
        caret.current = start + placeholder.length;
        onChange(command.slice(0, start) + placeholder + command.slice(end));
    };
    const focus = () => {
        input.current?.focus();
        if (caret.current !== null) input.current?.setSelectionRange(caret.current, caret.current);
        caret.current = null;
    };

    return (
        <Field
            label="Command"
            error={error}
            aside={!readOnly && <InsertMenu definition={definition} index={index} hasJobset={hasJobset} onInsert={insert} onClosed={focus} />}
        >
            {(control) => (
                <Textarea
                    {...control}
                    ref={input}
                    className="min-h-24 break-words font-mono"
                    maxLength={4000}
                    spellCheck={false}
                    placeholder="kicad-cli pcb export svg --output {out}/board.svg {board}"
                    value={command}
                    onChange={(event) => onChange(event.target.value)}
                />
            )}
        </Field>
    );
}
