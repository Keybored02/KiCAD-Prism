import { useMemo, useRef } from "react";
import { CircleAlert, FilterX, Loader2, MessagesSquare, RefreshCw } from "lucide-react";

import { CommentAuthorKindBadge } from "@/components/comment-author-kind-badge";
import { CommentClassIcon } from "@/components/comment-class-icon";
import { CommentSeverityBadge } from "@/components/comment-severity-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fetchJson } from "@/lib/api";
import { formatDate } from "@/lib/format-date";
import { useServerState } from "@/lib/server-state";
import { useScrollBelowHead } from "@/lib/use-scroll-below-head";
import { cn } from "@/lib/utils";
import { commentClassLabel, type Comment } from "@/types/comments";

import { RepositoryIssueRow, RepositoryIssuesNote } from "./repository-issue-row";
import { ReviewFilterBar } from "./review-filter-bar";
import { useReviewRun, type ReviewRun } from "./review-run-context";
import { clearedReviewFilters, isNarrowed } from "./review-url";
import { threadExcerpt } from "./thread-excerpt";
import { ThreadIssue } from "./thread-issue";
import { issuesUnder, useRepositoryIssues, type RepositoryIssue, type RepositoryIssues } from "./use-repository-issues";

interface TagList {
    releases: { tag: string; full_hash: string }[];
}

const NO_TAGS: ReadonlyMap<string, string> = new Map();

/** The tag of each tagged commit, read only when a comparison is in the list. */
function useCommitTags(projectId: string, wanted: boolean): ReadonlyMap<string, string> {
    const { data } = useServerState(
        wanted ? ["project", projectId, "release-tags"] : null,
        async (signal) => {
            const list = await fetchJson<TagList>(
                `/api/projects/${encodeURIComponent(projectId)}/releases?limit=500&include_total=false`, { signal },
            );
            return new Map(list.releases.map((release) => [release.full_hash, release.tag]));
        },
        { retainMs: 5 * 60_000 },
    );
    return data ?? NO_TAGS;
}

// The columns, rows and head of the component catalog, the project's model for a list.
const ROW = "grid items-center gap-3 px-3";
const COLUMNS = `${ROW} grid-cols-[minmax(16rem,1fr)_minmax(9rem,16rem)_7rem_6rem_7rem]`;
const COLUMNS_WITH_ISSUE = `${ROW} grid-cols-[minmax(16rem,1fr)_minmax(9rem,16rem)_8rem_7rem_6rem_7rem]`;
const HEADINGS = ["Comment", "Where", "Class", "Severity", "Created"];
const HEADINGS_WITH_ISSUE = ["Comment", "Where", "Issue", "Class", "Severity", "Created"];

function ThreadRow({ thread, issues, tags, onOpen }: {
    thread: Comment;
    /** Show the column with its issue. */
    issues: boolean;
    tags: ReadonlyMap<string, string>;
    onOpen: (thread: Comment) => void;
}) {
    const replies = thread.replies.length;
    const resolved = thread.status === "RESOLVED";
    const commitName = (sha: string | undefined) => (sha ? tags.get(sha) ?? sha.slice(0, 7) : "");
    // Where the row goes: a thread opens on the page it was written on.
    const written = thread.scope === "comparison"
        ? `Comparison ${commitName(thread.baseCommit)} → ${commitName(thread.compareCommit)}` : "Visualizers";
    return (
        // Not one button as a whole, because the issue in it is a link.
        // react-doctor-disable-next-line no-noninteractive-element-interactions - a larger target for the button in it, which the keyboard uses
        <li
            onClick={() => onOpen(thread)}
            className={cn(issues ? COLUMNS_WITH_ISSUE : COLUMNS, "h-16 cursor-pointer border-b transition-colors hover:bg-muted/30 has-[button:focus-visible]:ring-2 has-[button:focus-visible]:ring-inset has-[button:focus-visible]:ring-ring")}
        >
            <span className="min-w-0">
                <button
                    type="button"
                    className={cn("block w-full truncate text-left text-sm font-medium focus-visible:outline-none", resolved && "text-muted-foreground")}
                >
                    {threadExcerpt(thread)}
                </button>
                <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="truncate">{thread.author}</span>
                    <CommentAuthorKindBadge
                        authorKind={thread.authorKind}
                        authorClientId={thread.authorClientId}
                        authorClientName={thread.authorClientName}
                    />
                    {replies > 0 && <span className="shrink-0">· {replies === 1 ? "1 reply" : `${replies} replies`}</span>}
                    {resolved && <span className="shrink-0">· Resolved</span>}
                </span>
            </span>
            <span className="min-w-0">
                <span className="block truncate text-xs">
                    {(thread.comparisonDomain ?? thread.context) === "PCB" ? "PCB" : "Schematic"}
                    {thread.elementRef ? ` · ${thread.elementRef}` : ""}
                </span>
                <span className="block truncate text-xs text-muted-foreground" title={written}>{written}</span>
            </span>
            {issues && <span className="min-w-0"><ThreadIssue tracker={thread.tracker} /></span>}
            <span><Badge variant="secondary"><CommentClassIcon value={thread.commentClass ?? "general"} />{commentClassLabel(thread.commentClass ?? "general")}</Badge></span>
            <span><CommentSeverityBadge severity={thread.severity ?? "info"} /></span>
            <span className="truncate text-xs text-muted-foreground">{formatDate(thread.timestamp)}</span>
        </li>
    );
}

type Row = { thread: Comment } | { issue: RepositoryIssue };

/** Threads and issues, newest first. With threads still to load, only the issues newer than the last one. */
function rowsOf(threads: Comment[], repositoryIssues: RepositoryIssue[], more: boolean): Row[] {
    const time = (row: Row) => Date.parse("thread" in row ? row.thread.timestamp : row.issue.createdAt ?? "") || 0;
    const rows: Row[] = threads.map((thread) => ({ thread }));
    const oldest = more && rows.length > 0 ? time(rows[rows.length - 1]) : 0;
    for (const issue of repositoryIssues) {
        if (time({ issue }) >= oldest) rows.push({ issue });
    }
    // The sort is stable, so threads keep the order the server gave them.
    return rows.length > threads.length ? rows.sort((a, b) => time(b) - time(a)) : rows;
}

function ReviewList({ projectId, run, listing, repositoryIssues }: {
    projectId: string;
    run: ReviewRun;
    listing: RepositoryIssues | null;
    /** Those that the filters leave. */
    repositoryIssues: RepositoryIssue[];
}) {
    const { threads, hasMore } = run;
    const issues = run.issues || listing !== null;
    const onlyIssues = run.filters.source === "host";
    const more = hasMore && !onlyIssues;
    const rows = useMemo(() => rowsOf(onlyIssues ? [] : threads, repositoryIssues, more), [more, onlyIssues, repositoryIssues, threads]);
    const total = (onlyIssues ? 0 : run.total) + repositoryIssues.length;
    const headings = issues ? HEADINGS_WITH_ISSUE : HEADINGS;
    const scroller = useRef<HTMLDivElement>(null);
    const head = useRef<HTMLDivElement>(null);
    useScrollBelowHead(scroller, head);
    const tags = useCommitTags(projectId, threads.some((thread) => thread.scope === "comparison"));
    return (
        <div className="flex min-h-0 flex-1 flex-col border">
            <div ref={scroller} className="themed-scrollbar scroll-below-head min-h-0 flex-1 overflow-auto">
                <div className={issues ? "min-w-[880px]" : "min-w-[760px]"}>
                    <div ref={head} className={cn(issues ? COLUMNS_WITH_ISSUE : COLUMNS, "sticky top-0 z-10 border-b bg-muted py-2 text-xs font-medium text-muted-foreground")}>
                        {headings.map((heading) => <span key={heading}>{heading}</span>)}
                    </div>
                    <ul aria-label="Threads">
                        {rows.map((row) => ("thread" in row
                            ? <ThreadRow key={row.thread.id} thread={row.thread} issues={issues} tags={tags} onOpen={run.open} />
                            : <RepositoryIssueRow key={row.issue.url} issue={row.issue} provider={listing?.provider ?? null} className={COLUMNS_WITH_ISSUE} />))}
                    </ul>
                </div>
            </div>
            <div className="flex min-h-10 shrink-0 items-center justify-between gap-2 border-t bg-muted/20 px-3 py-1.5">
                <span className="text-xs tabular-nums text-muted-foreground" aria-live="polite">
                    1–{rows.length.toLocaleString()} of {total.toLocaleString()}
                </span>
                {listing && <RepositoryIssuesNote listing={listing} />}
                {more && (
                    <Button variant="ghost" size="sm" disabled={run.loadingMore} onClick={() => void run.loadMore()}>
                        {run.loadingMore && <Loader2 className="animate-spin" />}
                        Load more
                    </Button>
                )}
            </div>
        </div>
    );
}

/** Every thread of the project, on the design and on comparisons. Selecting one opens it where it was written. */
export function ReviewSection({ projectId, isAdmin }: { projectId: string; isAdmin: boolean }) {
    const run = useReviewRun();
    const { listing, refresh: refreshIssues } = useRepositoryIssues(projectId);
    if (!run) return null;
    const { filters, loading, error, threads } = run;
    const repositoryIssues = issuesUnder(filters, listing);
    const empty = repositoryIssues.length === 0 && (filters.source === "host" || threads.length === 0);
    const refresh = () => {
        run.refresh();
        void refreshIssues();
    };
    return (
        <div className="flex h-full min-h-0 flex-col bg-background">
            <ReviewFilterBar projectId={projectId} isAdmin={isAdmin} run={run} listing={listing} onRefresh={refresh} />
            <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
                {error && (
                    <Alert variant="destructive" className="w-full max-w-xl self-center">
                        <CircleAlert />
                        <AlertTitle>Review not loaded</AlertTitle>
                        <AlertDescription className="flex items-center justify-between gap-3">
                            <span className="truncate" title={error}>{error}</span>
                            <Button size="sm" variant="outline" onClick={run.refresh}><RefreshCw /> Retry</Button>
                        </AlertDescription>
                    </Alert>
                )}
                {loading ? (
                    <div className="flex min-h-64 flex-1 items-center justify-center text-muted-foreground" role="status" aria-label="Loading the review">
                        <Loader2 className="size-4 animate-spin" />
                    </div>
                ) : !empty ? (
                    <ReviewList projectId={projectId} run={run} listing={listing} repositoryIssues={repositoryIssues} />
                ) : !error && (
                    <div className="flex min-h-64 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
                        <MessagesSquare className="size-6" aria-hidden />
                        {isNarrowed(filters) ? "No matches" : filters.status === "all" ? "No threads" : `No ${filters.status} threads`}
                        {isNarrowed(filters) && (
                            <Button size="sm" variant="outline" onClick={() => run.setFilters(clearedReviewFilters(filters))}>
                                <FilterX /> Clear filters
                            </Button>
                        )}
                        {listing && <RepositoryIssuesNote listing={listing} />}
                    </div>
                )}
            </div>
        </div>
    );
}
