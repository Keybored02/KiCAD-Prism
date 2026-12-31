import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { RailItem } from "@/components/ui/rail-item";

import type { WorkflowStep } from "../types";

/** The parts of a workflow in the order they run. `null` is its details. */
export function StepList({ steps, selected, readOnly, onSelect, onAdd }: {
    steps: readonly WorkflowStep[];
    selected: number | null;
    readOnly: boolean;
    onSelect: (index: number | null) => void;
    onAdd: () => void;
}) {
    return (
        <nav aria-label="Steps" className="flex flex-col gap-px">
            <RailItem active={selected === null} onClick={() => onSelect(null)}>
                <span className="truncate">Details</span>
            </RailItem>
            {steps.map((step, index) => (
                <RailItem key={step.id} active={selected === index} onClick={() => onSelect(index)}>
                    <span className="font-mono text-xs text-muted-foreground">{index + 1}</span>
                    <span className="min-w-0 flex-1 truncate" title={step.name}>{step.name || "No name"}</span>
                </RailItem>
            ))}
            {!readOnly && steps.length < 30 && (
                <Button size="sm" variant="ghost" className="mt-1 justify-start" onClick={onAdd}>
                    <Plus />
                    Add step
                </Button>
            )}
        </nav>
    );
}
