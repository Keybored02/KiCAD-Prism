import type { ReactNode } from "react";
import { Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { OptionSelect } from "@/components/ui/option-select";
import { cn } from "@/lib/utils";

import type { WorkflowKeep } from "../types";
import { FieldError } from "./field";
import { choicesOf, IN_RELEASE, inRelease, keyOf, withInRelease } from "./labels";

// Between two panels there may be no room for one line: then each of the two names has its own.
const COLUMNS = "grid grid-cols-[1fr_1fr_8.5rem_3rem_2rem] gap-2 [@container_(max-width:30rem)]:grid-cols-[1fr_3rem_2rem]";
const WHOLE_LINE = "[@container_(max-width:30rem)]:col-span-3";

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
        <div role="group" aria-label="Files to keep" className="grid gap-2 [container-type:inline-size]">
            {keep.length > 0 && (
                <div aria-hidden className={`${COLUMNS} text-xs font-medium [@container_(max-width:30rem)]:hidden`}>
                    <span>Files to keep</span>
                    <span>Save as</span>
                    <span>In a release</span>
                    <span>Attach</span>
                </div>
            )}
            {keep.map((item, index) => (
                // react-doctor-disable-next-line no-array-index-as-key - a row is told apart by its position alone, and keeps no state
                <div key={index} className={`${COLUMNS} items-end`}>
                    <Cell label="Files to keep" className={WHOLE_LINE}>
                        <Input
                            aria-label={`Files to keep ${index + 1}`}
                            className="font-mono"
                            maxLength={300}
                            placeholder="*.pdf"
                            title={item.files}
                            value={item.files}
                            onChange={(event) => change(index, { files: event.target.value })}
                        />
                    </Cell>
                    <Cell label="Save as" className={WHOLE_LINE}>
                        <Input
                            aria-label={`Save as ${index + 1}`}
                            className="font-mono"
                            maxLength={300}
                            placeholder="Folder/ or {name}.pdf"
                            value={item.to}
                            onChange={(event) => change(index, { to: event.target.value })}
                        />
                    </Cell>
                    <Cell label="In a release">
                        <OptionSelect
                            label={`In a release ${index + 1}`}
                            className="w-full"
                            value={inRelease(item)}
                            options={choicesOf(IN_RELEASE)}
                            onChange={(value) => change(index, withInRelease(item, keyOf(IN_RELEASE, value)))}
                        />
                    </Cell>
                    <Cell label="Attach">
                        <Checkbox
                            aria-label={`Attach ${index + 1}`}
                            className="my-2.5 justify-self-center"
                            title={item.replaces ? "Only for files that don't replace Prism's" : "Publish on their own too, beside the release's zip"}
                            disabled={Boolean(item.replaces)}
                            checked={item.attach}
                            onCheckedChange={(checked) => change(index, { attach: checked === true })}
                        />
                    </Cell>
                    {!readOnly && (
                        <Button
                            type="button" size="icon-sm" variant="ghost" className="my-1" aria-label={`Don't keep ${item.files || "these files"}`} title="Remove"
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

/** A field of a row. Its label shows where the headings of the columns don't. */
function Cell({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
    return (
        <div className={cn("grid min-w-0 gap-2", className)}>
            <span aria-hidden className="hidden text-xs font-medium [@container_(max-width:30rem)]:block">{label}</span>
            {children}
        </div>
    );
}
