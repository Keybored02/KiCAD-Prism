import { useState } from "react";
import { toast } from "sonner";

import { useKicadVersions } from "@/hooks/use-kicad-versions";
import { usePoll, useServerState } from "@/lib/server-state";

import { checksRunning, readChecks, startChecks, type CheckKind } from "./check-data";

const POLL_MS = 3000;

/** KiCad's ERC and DRC of a revision, and how to run them. */
export function useDesignChecks(projectId: string, commit: string | null) {
    const documents = useKicadVersions(projectId, commit);
    const kinds: CheckKind[] = [];
    if (documents.data?.schematic) kinds.push("erc");
    if (documents.data?.pcb) kinds.push("drc");
    const read = useServerState(
        kinds.length ? ["project", projectId, "design-checks", commit] : null,
        // The counts alone: the violations are read by rule.
        (signal) => readChecks(projectId, commit, { limit: "1" }, signal),
    );
    const checks = read.data;
    const reported = new Set(checks?.kinds);
    const [starting, setStarting] = useState(false);
    const running = starting || Boolean(checks && checksRunning(checks));
    // A failed read keeps the last answer, and the next one follows.
    usePoll(running && !starting, read.refresh, { intervalMs: POLL_MS, onError: () => undefined });

    const run = async () => {
        setStarting(true);
        try {
            await startChecks(projectId, commit);
            await read.refresh();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not start the design checks");
        } finally {
            setStarting(false);
        }
    };

    return {
        /** What the revision can be checked for. */
        kinds,
        /** `null` when none have run, `undefined` when they could not be read. */
        checks,
        /** The kinds without a report. */
        missing: kinds.filter((kind) => !reported.has(kind)),
        documentsLoading: documents.loading,
        loading: kinds.length > 0 && read.loading,
        running,
        run,
        refresh: read.refresh,
    };
}

export type DesignChecksState = ReturnType<typeof useDesignChecks>;
