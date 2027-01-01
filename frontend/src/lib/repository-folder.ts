import { fetchJson } from "@/lib/api";
import { useServerState } from "@/lib/server-state";

export interface RepositoryFolder {
    /** Null when the repository has no page to open. */
    url: string | null;
    /** The Git server's name; null when only the repository's main page is known. */
    server: string | null;
    commit: string | null;
    /** The project's folder in the repository, empty at the root. */
    folder: string;
}

/**
 * Where to open a project's folder on its Git server, at `revision` (a commit
 * or branch) or on the default branch. Undefined until known, and when the
 * read fails: the link is a shortcut, so nothing else waits for it.
 */
export function useRepositoryFolder(projectId: string | null, revision: string | null): RepositoryFolder | undefined {
    const query = revision ? `?${new URLSearchParams({ ref: revision })}` : "";
    return useServerState(
        projectId ? ["project", projectId, "repository-folder", revision] : null,
        (signal) => fetchJson<RepositoryFolder>(
            `/api/projects/${projectId}/repository-folder${query}`,
            { signal },
            "Failed to find the repository's page",
        ),
    ).data;
}
