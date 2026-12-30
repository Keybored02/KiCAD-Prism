import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";

import type { CheckKind } from "./check-data";
import type { DesignChecksState } from "./use-design-checks";

const names = (kinds: CheckKind[]) => kinds.map((kind) => kind.toUpperCase()).join(" and ");

/** The checks that have no report yet: running, failed, or a button to run them. */
export function CheckRun({ state }: { state: DesignChecksState }) {
    const { checks, loading, missing, running } = state;
    if (loading) return <Loader2 className="size-4 animate-spin text-muted-foreground" role="status" aria-label="Loading design checks" />;
    if (checks === undefined) {
        return (
            <>
                <span className="text-muted-foreground">Design checks unavailable</span>
                <Button variant="outline" size="sm" onClick={() => void state.refresh()}>Retry</Button>
            </>
        );
    }
    if (!missing.length) return null;
    if (running) {
        return (
            <span role="status" className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                Running {names(missing)}…
            </span>
        );
    }
    const failed = checks?.status === "failed" || checks?.status === "cancelled";
    return (
        <>
            {failed && (
                <span className="text-destructive">
                    The run {checks.status === "failed" ? "failed" : "was cancelled"}
                    {checks.status === "failed" && checks.error && ` (${checks.error})`}
                </span>
            )}
            <Button variant="outline" size="sm" onClick={() => void state.run()}>
                {failed ? "Run again" : `Run ${names(missing)}`}
            </Button>
        </>
    );
}
