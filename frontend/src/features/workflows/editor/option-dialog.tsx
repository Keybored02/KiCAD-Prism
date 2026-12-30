import { useState } from "react";
import { Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { OptionSelect } from "@/components/ui/option-select";

import { CheckField } from "../option-fields";
import type { WorkflowOption } from "../types";
import { Field } from "./field";
import { choicesOf, keyOf, OPTION_TYPES } from "./labels";

interface Draft {
    type: WorkflowOption["type"];
    label: string;
    text: string;
    number: string;
    minimum: string;
    maximum: string;
    choices: { label: string; value: string }[];
    /** The choice it starts with. */
    chosen: number;
    value: string;
    on: boolean;
}

function draftOf(option: WorkflowOption | null): Draft {
    return {
        type: option?.type ?? "text",
        label: option?.label ?? "",
        text: option?.type === "text" ? option.default : "",
        number: option?.type === "number" ? String(option.default) : "1",
        minimum: option?.type === "number" ? String(option.minimum ?? "") : "",
        maximum: option?.type === "number" ? String(option.maximum ?? "") : "",
        choices: option?.type === "choice" ? option.choices : [{ label: "", value: "" }, { label: "", value: "" }],
        chosen: option?.type === "choice" ? Math.max(0, option.choices.findIndex(({ value }) => value === option.default)) : 0,
        value: option?.type === "switch" ? option.value : "",
        on: option?.type === "switch" ? option.default : false,
    };
}

function optionOf(draft: Draft): WorkflowOption {
    const label = draft.label.trim();
    const limit = (text: string) => (text === "" ? null : Number(text));
    if (draft.type === "text") return { type: "text", label, default: draft.text };
    if (draft.type === "switch") return { type: "switch", label, value: draft.value, default: draft.on };
    if (draft.type === "choice") {
        return { type: "choice", label, choices: draft.choices, default: (draft.choices[draft.chosen] ?? draft.choices[0]).value };
    }
    return { type: "number", label, minimum: limit(draft.minimum), maximum: limit(draft.maximum), default: Number(draft.number) };
}

/** What a workflow lets whoever runs it choose. */
export function OptionDialog({ option, onSave, onClose }: {
    option: WorkflowOption | null;
    onSave: (option: WorkflowOption) => void;
    onClose: () => void;
}) {
    const [draft, setDraft] = useState(() => draftOf(option));
    const change = (fields: Partial<Draft>) => setDraft((current) => ({ ...current, ...fields }));
    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="sm:max-w-md">
                <form className="grid gap-5" onSubmit={(event) => { event.preventDefault(); onSave(optionOf(draft)); }}>
                    <DialogHeader>
                        <DialogTitle>{option ? option.label : "New option"}</DialogTitle>
                        <DialogDescription className="sr-only">What whoever runs the workflow can choose</DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Name">
                            {({ id }) => <Input id={id} required maxLength={120} pattern=".*\S.*" value={draft.label} onChange={(event) => change({ label: event.target.value })} />}
                        </Field>
                        <Field label="Type">
                            {({ id }) => (
                                <OptionSelect
                                    id={id} className="w-full" value={draft.type} options={choicesOf(OPTION_TYPES)}
                                    onChange={(value) => change({ type: keyOf(OPTION_TYPES, value) })}
                                />
                            )}
                        </Field>
                    </div>
                    <TypeFields draft={draft} onChange={change} />
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
                        <Button type="submit">{option ? "Change" : "Add"}</Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}

function TypeFields({ draft, onChange }: { draft: Draft; onChange: (fields: Partial<Draft>) => void }) {
    if (draft.type === "text") {
        return (
            <Field label="Starts as">
                {({ id }) => <Input id={id} maxLength={500} value={draft.text} onChange={(event) => onChange({ text: event.target.value })} />}
            </Field>
        );
    }
    if (draft.type === "number") {
        return (
            <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Starts as">
                    {({ id }) => (
                        <Input
                            id={id} type="number" step="any" required min={draft.minimum || undefined} max={draft.maximum || undefined}
                            value={draft.number} onChange={(event) => onChange({ number: event.target.value })}
                        />
                    )}
                </Field>
                <Field label="Minimum">
                    {({ id }) => <Input id={id} type="number" step="any" value={draft.minimum} onChange={(event) => onChange({ minimum: event.target.value })} />}
                </Field>
                <Field label="Maximum">
                    {({ id }) => <Input id={id} type="number" step="any" value={draft.maximum} onChange={(event) => onChange({ maximum: event.target.value })} />}
                </Field>
            </div>
        );
    }
    if (draft.type === "switch") {
        return (
            <>
                <Field label="Text in the command when on">
                    {({ id }) => (
                        <Input
                            id={id} className="font-mono" required maxLength={500} placeholder="--no-tracks"
                            value={draft.value} onChange={(event) => onChange({ value: event.target.value })}
                        />
                    )}
                </Field>
                <CheckField label="Starts on" checked={draft.on} onChange={(on) => onChange({ on })} />
            </>
        );
    }
    return <ChoiceFields draft={draft} onChange={onChange} />;
}

function ChoiceFields({ draft: { choices, chosen }, onChange }: { draft: Draft; onChange: (fields: Partial<Draft>) => void }) {
    const change = (index: number, fields: Partial<Draft["choices"][number]>) =>
        onChange({ choices: choices.map((choice, at) => (at === index ? { ...choice, ...fields } : choice)) });
    const remove = (index: number) => onChange({
        choices: choices.filter((_, at) => at !== index),
        chosen: chosen === index ? 0 : chosen > index ? chosen - 1 : chosen,
    });
    return (
        <>
            <div role="group" aria-label="Choices" className="grid gap-2">
                <div aria-hidden className="grid grid-cols-[1fr_1fr_2rem] gap-2 text-xs font-medium">
                    <span>Choice</span>
                    <span>Text in the command</span>
                </div>
                {choices.map((choice, index) => (
                    // react-doctor-disable-next-line no-array-index-as-key - a choice is told apart by its position alone, and keeps no state
                    <div key={index} className="grid grid-cols-[1fr_1fr_2rem] items-center gap-2">
                        <Input
                            aria-label={`Choice ${index + 1}`} required maxLength={120} pattern=".*\S.*"
                            value={choice.label} onChange={(event) => change(index, { label: event.target.value })}
                        />
                        <Input
                            aria-label={`Text in the command ${index + 1}`} className="font-mono" maxLength={500}
                            value={choice.value} onChange={(event) => change(index, { value: event.target.value })}
                        />
                        {choices.length > 1 && (
                            <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove choice ${index + 1}`} title="Remove" onClick={() => remove(index)}>
                                <X />
                            </Button>
                        )}
                    </div>
                ))}
                {choices.length < 50 && (
                    <Button
                        type="button" size="sm" variant="ghost" className="justify-self-start"
                        onClick={() => onChange({ choices: [...choices, { label: "", value: "" }] })}
                    >
                        <Plus />
                        Add choice
                    </Button>
                )}
            </div>
            <Field label="Starts as">
                {({ id }) => (
                    <OptionSelect
                        id={id} className="w-full" value={String(chosen)}
                        options={choices.map(({ label }, index) => ({ value: String(index), label: label || `Choice ${index + 1}` }))}
                        onChange={(value) => onChange({ chosen: Number(value) })}
                    />
                )}
            </Field>
        </>
    );
}
