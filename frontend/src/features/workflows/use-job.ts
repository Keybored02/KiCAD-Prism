import { useEffect, useRef, useState } from "react";

import { isAbortError, isTerminalJobStatus, watchPrismJob, type PrismJobStatus } from "@/lib/jobs";

export interface WatchedJob {
    job: PrismJobStatus | null;
    logs: string[];
    /** The watch itself failed. The job may still be going. */
    error: string | null;
}

const NOTHING: WatchedJob = { job: null, logs: [], error: null };

/** Follow a job until it ends. Use a new component, by key, for another job. */
export function useJob(jobId: string | null, onEnd?: () => void): WatchedJob {
    const [watched, setWatched] = useState(NOTHING);
    const onEndRef = useRef(onEnd);
    useEffect(() => { onEndRef.current = onEnd; });

    useEffect(() => {
        if (!jobId) return;
        const controller = new AbortController();
        void watchPrismJob(jobId, {
            signal: controller.signal,
            includeLogs: true,
            onUpdate: (job, logs) => setWatched({ job, logs, error: null }),
        }).catch((error: unknown) => {
            if (isAbortError(error)) return;
            setWatched((current) => ({ ...current, error: error instanceof Error ? error.message : "Could not follow the run" }));
        }).finally(() => { if (!controller.signal.aborted) onEndRef.current?.(); });
        return () => controller.abort();
    }, [jobId]);

    return watched;
}

export const jobActive = ({ job, error }: WatchedJob) => !error && !(job && isTerminalJobStatus(job.status));
