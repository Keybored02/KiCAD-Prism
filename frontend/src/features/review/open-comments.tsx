import { MessagesSquare } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { fetchJson } from "@/lib/api";
import { useServerState } from "@/lib/server-state";

import { openReviewFilters, reviewListParams } from "./review-url";

const REFRESH_MS = 30_000;

/** How many threads of the project are open, on the design and on comparisons. `watch` is false while off screen. */
function useOpenComments(projectId: string, watch: boolean) {
    return useServerState(
        watch ? ["project", projectId, "open-comments"] : null,
        async (signal) => {
            const page = await fetchJson<{ total: number }>(
                `/api/projects/${encodeURIComponent(projectId)}/review-threads?status=open&limit=1`,
                { signal },
                "Failed to load the open comments",
            );
            return page.total;
        },
        { pollMs: REFRESH_MS, whileVisible: true, retainMs: REFRESH_MS },
    );
}

/** The address of the review list with every open thread, from the page it is on. */
function useReviewHref(): string {
    const [searchParams] = useSearchParams();
    return `?${reviewListParams(searchParams, openReviewFilters())}`;
}

/** A row of the release checks: how many threads are still open. A warning, it blocks nothing. */
export function OpenCommentsCheck({ projectId, watch }: { projectId: string; watch: boolean }) {
    const { data: count, error } = useOpenComments(projectId, watch);
    const href = useReviewHref();
    return (
        <div className="flex h-7 items-center gap-2 text-sm">
            <Link to={href} className="min-w-0 flex-1 truncate rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Open comments
            </Link>
            {count !== undefined ? (
                <Badge variant={count > 0 ? "warning" : "secondary"} className="border-transparent">{count.toLocaleString()}</Badge>
            ) : error && <span className="text-xs text-muted-foreground" title={error.message}>Not loaded</span>}
        </div>
    );
}

/** One line before publishing, only when threads are still open. */
export function OpenCommentsNotice({ projectId, watch }: { projectId: string; watch: boolean }) {
    const { data: count } = useOpenComments(projectId, watch);
    const href = useReviewHref();
    if (!count) return null;
    return (
        <Link to={href} className="flex w-fit items-center gap-1.5 rounded text-xs text-warning hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <MessagesSquare className="size-3.5" aria-hidden />
            {count === 1 ? "1 open comment" : `${count.toLocaleString()} open comments`}
        </Link>
    );
}
