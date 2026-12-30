import type { ReactNode } from "react";
import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { WorkflowStep } from "../types";

/** The parts of a workflow in the order they run. `null` is its name and folder. */
export function StepList({ steps, selected, readOnly, onSelect, onAdd }: {
    steps: readonly WorkflowStep[];
    selected: number | null;
    readOnly: boolean;
    onSelect: (index: number | null) => void;
    onAdd: () => void;
}) {
    return (
        <nav aria-label="Steps" className="flex flex-col gap-px">
            <Row active={selected === null} onClick={() => onSelect(null)}>
                <span className="truncate">Details</span>
            </Row>
            {steps.map((step, index) => (
                <Row key={step.id} active={selected === index} onClick={() => onSelect(index)}>
                    <span className="font-mono text-xs text-muted-foreground">{index + 1}</span>
                    <span className="min-w-0 flex-1 truncate" title={step.name}>{step.name || "No name"}</span>
                </Row>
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

function Row({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-current={active ? "step" : undefined}
            className={cn(
                "flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm leading-snug focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                active ? "bg-muted font-medium" : "hover:bg-muted/40",
            )}
        >
            {children}
        </button>
    );
}
