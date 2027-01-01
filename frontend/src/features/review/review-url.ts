import { applyOpenComparisonParams, clearComparisonParams } from "@/components/design-comparison/comparison-url";
import type { ComparisonSelection } from "@/components/design-comparison/comparison-selection-bridge";
import { COMMENT_CLASSES, COMMENT_SEVERITIES, type Comment, type CommentClass, type CommentSeverity } from "@/types/comments";

/**
 * How the address bar holds a review: `review` is the list's filters, `comment`
 * the thread open on the design or on a comparison. Both together are a thread
 * opened from the list, which is when Previous and Next show.
 */

export type ReviewStatus = "open" | "resolved" | "all";
export type ReviewScope = "canvas" | "comparison";
/** Threads with an issue, without one, or whose issue is not synced. */
export type ReviewIssue = "linked" | "none" | "failed";
/** Threads written in Prism, or issues written on the code host. */
export type ReviewSource = "prism" | "host";

export interface ReviewFilters {
    status: ReviewStatus;
    scope: ReviewScope | null;
    commentClass: CommentClass | null;
    severity: CommentSeverity | null;
    /** The `key` of one of the list's authors. */
    author: string | null;
    issue: ReviewIssue | null;
    source: ReviewSource | null;
}

const NO_REVIEW_FILTERS: ReviewFilters = {
    status: "open", scope: null, commentClass: null, severity: null, author: null, issue: null, source: null,
};

/** More than the status narrows the list. */
export function isNarrowed(filters: ReviewFilters): boolean {
    return Boolean(filters.scope || filters.commentClass || filters.severity || filters.author || filters.issue || filters.source);
}

/** Every open thread, what the list shows at first. */
export function openReviewFilters(): ReviewFilters {
    return { ...NO_REVIEW_FILTERS };
}

/** Every filter off but the status. */
export function clearedReviewFilters(filters: ReviewFilters): ReviewFilters {
    return { ...NO_REVIEW_FILTERS, status: filters.status };
}

const STATUSES: readonly ReviewStatus[] = ["open", "resolved", "all"];
const SCOPES: readonly ReviewScope[] = ["canvas", "comparison"];
const ISSUES: readonly ReviewIssue[] = ["linked", "none", "failed"];
const SOURCES: readonly ReviewSource[] = ["prism", "host"];

function oneOf<T extends string>(values: readonly T[], raw: string | null): T | null {
    return values.find((value) => value === raw) ?? null;
}

/** The filters as the query of `/review-threads`. */
export function threadsQuery(filters: ReviewFilters): string {
    const query = new URLSearchParams({ status: filters.status });
    if (filters.scope) query.set("scope", filters.scope);
    if (filters.commentClass) query.set("commentClass", filters.commentClass);
    if (filters.severity) query.set("severity", filters.severity);
    if (filters.author) query.set("author", filters.author);
    if (filters.issue) query.set("issue", filters.issue);
    return query.toString();
}

/** The threads under the filters as a ZIP, to read outside Prism. */
export function reviewReportUrl(projectId: string, filters: ReviewFilters): string {
    return `/api/projects/${encodeURIComponent(projectId)}/review-threads/report?${threadsQuery(filters)}`;
}

/** The filters as `review` spells them. */
export function reviewQuery(filters: ReviewFilters): string {
    return threadsQuery(filters) + (filters.source ? `&source=${filters.source}` : "");
}

export function readReviewFilters(params: URLSearchParams): ReviewFilters {
    const query = new URLSearchParams(params.get("review") ?? "");
    return {
        status: oneOf(STATUSES, query.get("status")) ?? "open",
        scope: oneOf(SCOPES, query.get("scope")),
        commentClass: oneOf(COMMENT_CLASSES, query.get("commentClass")),
        severity: oneOf(COMMENT_SEVERITIES, query.get("severity")),
        author: query.get("author") || null,
        issue: oneOf(ISSUES, query.get("issue")),
        source: oneOf(SOURCES, query.get("source")),
    };
}

/** The list, with these filters and nothing open. */
export function reviewListParams(params: URLSearchParams, filters: ReviewFilters): URLSearchParams {
    const next = clearComparisonParams(params, { keepSection: false });
    next.delete("comment");
    next.set("section", "review");
    next.set("review", reviewQuery(filters));
    return next;
}

/** What says where a thread was written. */
export type ThreadPlace = Pick<Comment, "id" | "scope" | "context" | "baseCommit" | "compareCommit" | "comparisonDomain">;

/** One thread, open where it was written. The revision on the page stays. */
export function threadParams(params: URLSearchParams, thread: ThreadPlace): URLSearchParams {
    let next: URLSearchParams;
    if (thread.scope === "comparison" && thread.baseCommit && thread.compareCommit) {
        next = applyOpenComparisonParams(params, {
            base: thread.baseCommit,
            compare: thread.compareCommit,
            diff: (thread.comparisonDomain ?? thread.context) === "PCB" ? "pcb" : "sch",
        });
    } else {
        next = clearComparisonParams(params, { keepSection: false });
        next.set("section", "visualizers");
        next.set("tab", thread.context === "PCB" ? "pcb" : "sch");
        // What a link framed or selected would compete with the thread for the view.
        for (const key of ["sel", "nets", "page", "bbox"]) next.delete(key);
    }
    next.set("comment", thread.id);
    return next;
}

/** `threadParams` for a thread of the list, with the list to go back to. */
export function reviewThreadParams(params: URLSearchParams, thread: Comment, filters: ReviewFilters): URLSearchParams {
    const next = threadParams(params, thread);
    next.set("review", reviewQuery(filters));
    return next;
}

/**
 * The change a comparison thread is about. The discussion saves it as the
 * decision's id, followed by the designator or the single change in it.
 */
export function comparisonThreadSelection(semanticItemId: string | null | undefined): ComparisonSelection {
    if (!semanticItemId) return null;
    const instance = semanticItemId.lastIndexOf("::instance:");
    if (instance > 0) {
        return {
            kind: "instance",
            id: semanticItemId.slice(0, instance),
            reference: semanticItemId.slice(instance + "::instance:".length),
        };
    }
    const item = semanticItemId.lastIndexOf("::item:");
    if (item > 0) return { kind: "item", id: semanticItemId.slice(item + "::item:".length) };
    return { kind: "group", id: semanticItemId };
}
