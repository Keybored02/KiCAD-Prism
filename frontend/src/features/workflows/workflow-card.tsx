import type { ReactNode } from "react";

import { Heading } from "@/components/ui/heading";
import { cn } from "@/lib/utils";

import type { Workflow, WorkflowDefinition } from "./types";
import { WorkflowIcon } from "./workflow-icon";

/** A workflow. A click anywhere on it runs it, except on the menu in `children`. */
export function WorkflowCard({ workflow, onRun, disabled, children }: {
    workflow: Workflow;
    onRun: () => void;
    disabled: boolean;
    children?: ReactNode;
}) {
    const { definition, settings, shared, origin, customized } = workflow;
    const mark = settings.hidden ? "Hidden" : shared ? "Shared" : origin === "prism" && customized ? "Edited" : "";
    return <ActionCard definition={definition} mark={mark} onClick={onRun} disabled={disabled}>{children}</ActionCard>;
}

/** The card alone. A click anywhere on it does `onClick`. */
export function ActionCard({ definition, mark, onClick, disabled = false, children }: {
    definition: Pick<WorkflowDefinition, "name" | "description" | "icon" | "save_to">;
    mark?: string;
    onClick: () => void;
    disabled?: boolean;
    children?: ReactNode;
}) {
    return (
        <div className={cn(
            "relative flex flex-col items-start rounded-lg border bg-card p-6 text-left text-card-foreground shadow-sm transition-colors",
            !disabled && "hover:border-primary/50",
        )}>
            <div className={cn("mb-4 rounded-md bg-primary/10 p-2 text-primary", disabled && "opacity-50")}>
                <WorkflowIcon definition={definition} className="h-6 w-6" />
            </div>
            <Heading level="group" className={cn("mb-1", disabled && "opacity-50")}>
                <button
                    type="button"
                    onClick={onClick}
                    disabled={disabled}
                    className="text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring disabled:cursor-not-allowed"
                >
                    {definition.name}
                </button>
            </Heading>
            <p className={cn("text-sm text-muted-foreground", disabled && "opacity-50")}>{definition.description}</p>
            <div className="absolute right-3 top-3 flex items-center gap-1">
                {mark && <span className="text-xs text-muted-foreground">{mark}</span>}
                {children}
            </div>
        </div>
    );
}
