import { Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { OptionSelect } from "@/components/ui/option-select";

import type { WorkflowKeep } from "../types";
import { FieldError } from "./field";
import { choicesOf, IN_RELEASE, inRelease, keyOf, withInRelease } from "./labels";

const COLUMNS = "grid grid-cols-[1fr_1fr_8.5rem_3rem_2rem] gap-2";

/** Which of a step's files are kept, and where. */
export function KeepFields({ keep, readOnly, error, onChange }: {
    keep: readonly WorkflowKeep[];
    readOnly: boolean;
    error?: string;
    onChange: (keep: WorkflowKeep[]) => void;
}) {
    const change = (index: number, fields: Partial<WorkflowKeep>) =>
        onChange(keep.map((item, at) => (at === index ? { ...item, ...fields } : item)));
    return (
        <div role="group" aria-label="Files to keep" className="grid gap-2">
            {keep.length > 0 && (
                <div aria-hidden className={`${COLUMNS} text-xs font-medium`}>
                    <span>Files to keep</span>
                    <span>Save as</span>
                    <span>In a release</span>
                    <span>Attach</span>
                </div>
            )}
            {keep.map((item, index) => (
                // react-doctor-disable-next-line no-array-index-as-key - a row is told apart by its position alone, and keeps no state
                <div key={index} className={`${COLUMNS} items-center`}>
                    <Input
                        aria-label={`Files to keep ${index + 1}`}
                        className="font-mono"
                        maxLength={300}
                        placeholder="*.pdf"
                        title={item.files}
                        value={item.files}
                        onChange={(event) => change(index, { files: event.target.value })}
                    />
                    <Input
                        aria-label={`Save as ${index + 1}`}
                        className="font-mono"
                        maxLength={300}
                        placeholder="Folder/ or {name}.pdf"
                        value={item.to}
                        onChange={(event) => change(index, { to: event.target.value })}
                    />
                    <OptionSelect
                        label={`In a release ${index + 1}`}
                        className="w-full"
                        value={inRelease(item)}
                        options={choicesOf(IN_RELEASE)}
                        onChange={(value) => change(index, withInRelease(item, keyOf(IN_RELEASE, value)))}
                    />
                    <Checkbox
                        aria-label={`Attach ${index + 1}`}
                        className="justify-self-center"
                        title={item.replaces ? "Only for files that don't replace Prism's" : "Publish on their own too, beside the release's zip"}
                        disabled={Boolean(item.replaces)}
                        checked={item.attach}
                        onCheckedChange={(checked) => change(index, { attach: checked === true })}
                    />
                    {!readOnly && (
                        <Button
                            type="button" size="icon-sm" variant="ghost" aria-label={`Don't keep ${item.files || "these files"}`} title="Remove"
                            onClick={() => onChange(keep.filter((_, at) => at !== index))}
                        >
                            <X />
                        </Button>
                    )}
                </div>
            ))}
            <FieldError message={error} />
            {!readOnly && keep.length < 20 && (
                <Button
                    type="button" size="sm" variant="ghost" className="justify-self-start"
                    onClick={() => onChange([...keep, { files: "", to: "", domain: keep.at(-1)?.domain ?? "documentation", replaces: "", attach: false }])}
                >
                    <Plus />
                    {keep.length > 0 ? "Add files" : "Keep files"}
                </Button>
            )}
        </div>
    );
}
