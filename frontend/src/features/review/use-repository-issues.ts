import { fetchJson } from "@/lib/api";
import { useServerState } from "@/lib/server-state";

import type { ReviewFilters } from "./review-url";

/** An open issue of the repository that was not written in Prism. */
export interface RepositoryIssue {
    number: number | null;
    url: string;
    title: string;
    labels: string[];
    assignees: string[];
    author: string;
    createdAt: string | null;
}

export interface RepositoryIssues {
    /** "off" when the project does not show them, which is the default. */
    mode: "off" | "all" | "label";
    provider: string | null;
    /** Newest first. */
    issues: RepositoryIssue[];
    /** When the list was last read from the host; null before the first time. */
    readAt: string | null;
    /** Only the newest are listed. */
    truncated: boolean;
    /** Why the last read failed. The list is the one before it. */
    error: string | null;
}

const REFRESH_MS = 30_000;

/** The repository's issues that this project shows in Review, once they are known and turned on. */
export function useRepositoryIssues(projectId: string) {
    const { data, refresh } = useServerState(
        ["project", projectId, "repository-issues"],
        (signal) => fetchJson<RepositoryIssues>(
            `/api/projects/${encodeURIComponent(projectId)}/tracker/issues`, { signal }, "Failed to load the repository's issues",
        ),
        { pollMs: REFRESH_MS, whileVisible: true },
    );
    return { listing: data && data.mode && data.mode !== "off" ? data : null, refresh };
}

/** The issues that the filters leave. They are all open, and have no class, severity or place in Prism. */
export function issuesUnder(filters: ReviewFilters, listing: RepositoryIssues | null): RepositoryIssue[] {
    const { status, scope, commentClass, severity, author, issue, source } = filters;
    if (!listing || source === "prism" || status === "resolved") return [];
    if (scope || commentClass || severity || author || (issue && issue !== "linked")) return [];
    return listing.issues;
}
