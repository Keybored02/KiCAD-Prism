import { ChevronRight } from "lucide-react";

import { Badge } from "@/components/ui/badge";

import type { BuildDetail } from "../../types";
import { useBuildLogs } from "../../use-build-logs";

/** How each workflow of a build ended. A build without them reads nothing. */
export function useBuildWorkflows(projectId: string, { build, configuration }: BuildDetail) {
    const included = (configuration?.workflows?.chosen.length ?? 0) > 0;
    const { data } = useBuildLogs(projectId, included ? build.id : null);
    return (data?.workflows ?? []).map(({ folder, name, steps }) => ({
        folder, name, failed: steps.filter((step) => step.status === "failed"),
    }));
}

/** The workflows of a build beside its DRC and ERC. A failed step opens its log. */
export function WorkflowChecks({ workflows, onOpenLog }: {
    workflows: ReturnType<typeof useBuildWorkflows>;
    onOpenLog: (stepId: string) => void;
}) {
    return workflows.map(({ folder, name, failed }) => (
        <div key={folder}>
            <div className="flex h-7 items-center gap-2 text-sm">
                <span className="flex-1 truncate" title={name}>{name}</span>
                {failed.length > 0 ? <Badge variant="warning">{failed.length} failed</Badge> : <Badge variant="secondary">Done</Badge>}
            </div>
            {failed.map((step) => (
                <button
                    key={step.id}
                    type="button"
                    title={step.reason}
                    className="flex h-6 w-full items-center gap-2 rounded-sm pl-3 text-left text-xs text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                    onClick={() => onOpenLog(step.id)}
                >
                    <span className="flex-1 truncate">{step.name}</span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden />
                </button>
            ))}
        </div>
    ));
}
