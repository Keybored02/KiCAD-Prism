import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import type { WorkflowDefinition } from "../types";
import { iconOf, WORKFLOW_ICONS, WorkflowIcon } from "../workflow-icon";

/** The workflow's icon. A click offers the others. */
export function IconPicker({ definition, onChange }: { definition: WorkflowDefinition; onChange: (icon: string) => void }) {
    const [open, setOpen] = useState(false);
    const chosen = iconOf(definition);
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button type="button" size="icon" variant="outline" aria-label={`Icon: ${WORKFLOW_ICONS[chosen][0]}`} title="Icon">
                    <WorkflowIcon definition={definition} />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="grid w-auto grid-cols-8 gap-1 p-2" role="group" aria-label="Icons">
                {Object.entries(WORKFLOW_ICONS).map(([name, [label, Icon]]) => (
                    <Button
                        key={name} type="button" size="icon-sm" variant={name === chosen ? "secondary" : "ghost"}
                        aria-pressed={name === chosen} aria-label={label} title={label}
                        onClick={() => { onChange(name); setOpen(false); }}
                    >
                        <Icon />
                    </Button>
                ))}
            </PopoverContent>
        </Popover>
    );
}
