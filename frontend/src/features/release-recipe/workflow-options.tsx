import { useState, type FormEvent } from "react";
import { ChevronRight } from "lucide-react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { CheckField } from "@/features/workflows/option-fields";
import { RunChoicesFields } from "@/features/workflows/run-choices";
import { cn } from "@/lib/utils";

import type { RecipeWorkflows } from "./use-recipe-workflows";

/** What a workflow lets someone choose, closed until it is opened. */
export function WorkflowOptions({ projectId, row, title, note, variants = false, disabled, className }: {
    projectId: string;
    row: RecipeWorkflows["rows"][number];
    title: string;
    note: string;
    /** The release's own files are always of its variant. The others can be of more. */
    variants?: boolean;
    disabled: boolean;
    className?: string;
}) {
    const [open, setOpen] = useState(false);
    const { workflow: { definition }, chosen, sameVariant, setSameVariant } = row;
    /** A closed field can't show what is wrong with it, nor get the focus. */
    const showWrong = ({ target }: FormEvent) => {
        setOpen(true);
        requestAnimationFrame(() => (target as HTMLInputElement).reportValidity());
    };
    return (
        // Without a variant it can't be saved, so what is missing stays in sight.
        <Collapsible open={open || (variants && !chosen.ready)} onOpenChange={setOpen}>
            <CollapsibleTrigger className={cn("group flex w-full items-center gap-2 p-3 text-left text-sm hover:bg-accent/50", className)}>
                <ChevronRight className="h-4 w-4 shrink-0 transition-transform group-data-[state=open]:rotate-90" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{title}</span>
                <span className="text-xs text-muted-foreground">{note}</span>
            </CollapsibleTrigger>
            {/* Closed fields are still checked before they are saved. */}
            <CollapsibleContent forceMount className="data-[state=closed]:hidden" onInvalidCapture={open ? undefined : showWrong}>
                <fieldset disabled={disabled} className={cn("grid gap-4 p-3", className)}>
                    <RunChoicesFields
                        projectId={projectId} definition={definition}
                        chosen={variants ? chosen : { ...chosen, byVariant: false }}
                    />
                    {variants && sameVariant !== null && (
                        <CheckField label="Same variant as the release" checked={sameVariant} onChange={setSameVariant} />
                    )}
                </fieldset>
            </CollapsibleContent>
        </Collapsible>
    );
}
