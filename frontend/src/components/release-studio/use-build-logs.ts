import { useServerState } from "@/lib/server-state";

import * as api from "./api";

const key = (projectId: string, buildId: string) => ["release-studio", "logs", projectId, buildId];

/** Which steps of a build have a log, and how its workflows ended. Reads nothing without a build. */
export function useBuildLogs(projectId: string, buildId: string | null) {
    return useServerState(
        buildId ? key(projectId, buildId) : null, (signal) => api.listBuildLogs(projectId, buildId ?? "", signal),
    );
}

/** One step's log. */
export function useBuildLog(projectId: string, buildId: string, stepId: string) {
    return useServerState(
        [...key(projectId, buildId), stepId], (signal) => api.fetchBuildLog(projectId, buildId, stepId, signal),
    );
}
