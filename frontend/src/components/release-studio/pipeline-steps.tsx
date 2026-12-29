import { Ban, Check, Circle, Loader2, X } from "lucide-react";

import type { PipelineStep, PipelineStepStatus } from "./types";

/** The steps of a job with their state and time. A click on one opens its log. */
export function PipelineSteps({ steps, openStep, onOpenStep }: {
    steps: PipelineStep[];
    openStep: string | null;
    onOpenStep: (id: string | null) => void;
}) {
    return (
        <ol className="space-y-1">
            {steps.map((step) => {
                const open = openStep === step.id;
                return (
                    <li key={step.id} className="border">
                        <button
                            type="button"
                            aria-expanded={open}
                            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                            onClick={() => onOpenStep(open ? null : step.id)}
                        >
                            <StatusIcon status={step.status} />
                            <span className="flex-1">{step.name}</span>
                            {typeof step.elapsed_ms === "number" && (
                                <span className="text-xs text-muted-foreground">
                                    {(step.elapsed_ms / 1000).toFixed(1)}s
                                </span>
                            )}
                        </button>
                        {open && (step.log || step.message) && (
                            <pre className="max-h-64 overflow-auto border-t bg-muted/30 p-2 text-xs">
                                {step.message ? `${step.message}\n` : ""}
                                {step.log}
                            </pre>
                        )}
                    </li>
                );
            })}
        </ol>
    );
}

export function StatusIcon({ status }: { status: PipelineStepStatus }) {
    if (status === "in_progress") {
        return <Loader2 className="h-4 w-4 animate-spin text-warning" aria-label="in progress" />;
    }
    if (status === "success") {
        return <Check className="h-4 w-4 text-success" aria-label="success" />;
    }
    if (status === "failure") {
        return <X className="h-4 w-4 text-destructive" aria-label="failure" />;
    }
    if (status === "cancelled") {
        return <Ban className="h-4 w-4 text-warning" aria-label="cancelled" />;
    }
    return <Circle className="h-3 w-3 text-muted-foreground" aria-label={status} />;
}
