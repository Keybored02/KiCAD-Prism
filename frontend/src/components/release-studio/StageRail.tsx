import { Ban, Check, Circle, CircleDot, X } from "lucide-react";

import { ReleaseSupplyDot } from "@/features/supply/release-supply-dot";
import { RailItem } from "@/components/ui/rail-item";
import { cn } from "@/lib/utils";

import { RUN_STAGES } from "./flow";
import type { RunStage, StageState } from "./types";

const ICONS: Record<StageState, typeof Check> = {
    done: Check,
    active: CircleDot,
    failed: X,
    cancelled: Ban,
    pending: Circle,
    locked: Circle,
};

const TONES: Record<StageState, string> = {
    done: "text-success",
    active: "text-foreground",
    failed: "text-destructive",
    cancelled: "text-warning",
    pending: "text-muted-foreground",
    locked: "text-muted-foreground",
};

/** The ordered stages of a run, with a one-line summary of each.
 *
 * Sequential to read, random-access to use: every stage stays clickable
 * whatever its state, because a run is re-entered far more often than it is
 * walked through once.
 */
export function StageRail({
    stage,
    states,
    summaries,
    onSelect,
    supply,
}: {
    stage: RunStage;
    states: Record<RunStage, StageState>;
    summaries: Partial<Record<RunStage, string>>;
    onSelect: (next: RunStage) => void;
    /** The build whose supply check the Outputs stage shows as a dot, when it has one. */
    supply?: { projectId: string; buildId: string };
}) {
    return (
        <nav aria-label="Run stages" className="flex flex-col gap-px">
            {RUN_STAGES.map((item, index) => {
                const state = states[item.id];
                const Icon = ICONS[state];
                const active = stage === item.id;
                return (
                    <RailItem
                        key={item.id}
                        active={active}
                        onClick={() => onSelect(item.id)}
                        disabled={state === "locked"}
                        // Exposed so the stage's state is assertable: it is
                        // otherwise carried only by an icon, and "a finished
                        // run's ticks leaking onto a new one" is exactly the
                        // regression worth catching.
                        data-state={state}
                        className={cn(state === "locked" && "cursor-not-allowed opacity-50 hover:bg-transparent")}
                    >
                        <Icon className={cn("h-4 w-4 shrink-0", TONES[state])} />
                        <span className="font-mono text-xs text-muted-foreground">
                            {index + 1}
                        </span>
                        {item.id === "outputs" && supply ? <ReleaseSupplyDot projectId={supply.projectId} buildId={supply.buildId} /> : null}
                        <span className="min-w-0 flex-1">
                            <span className="block truncate">{item.label}</span>
                            {summaries[item.id] && (
                                <span className="block truncate text-xs text-muted-foreground">
                                    {summaries[item.id]}
                                </span>
                            )}
                        </span>
                    </RailItem>
                );
            })}
        </nav>
    );
}

export default StageRail;
