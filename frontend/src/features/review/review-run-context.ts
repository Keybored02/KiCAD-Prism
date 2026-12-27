import { createContext, useContext } from "react";

import type { Comment } from "@/types/comments";

import type { ReviewFilters } from "./review-url";

export interface ReviewAuthor {
    key: string;
    name: string;
    count: number;
}

/**
 * The review list and the thread open from it. The threads stay as they were
 * read while one is open, so resolving it does not renumber the rest.
 */
export interface ReviewRun {
    filters: ReviewFilters;
    setFilters: (filters: ReviewFilters) => void;
    threads: Comment[];
    /** Threads under the filters, loaded or not. */
    total: number;
    authors: ReviewAuthor[];
    /** The project publishes threads as issues, or has some that were. */
    issues: boolean;
    /** Nothing to show yet for these filters. */
    loading: boolean;
    error: string | null;
    /** Reads the list again. */
    refresh: () => void;
    /** More threads than the ones loaded. */
    hasMore: boolean;
    loadingMore: boolean;
    loadMore: () => Promise<void>;
    /** The open thread's place in the list; -1 when it is not in it. */
    index: number;
    /** A thread of the list is open on the design or on a comparison. */
    reviewing: boolean;
    open: (thread: Comment) => void;
    /** Moves to the thread before (-1) or after (1). */
    step: (by: -1 | 1) => Promise<void>;
    backToList: () => void;
}

export const ReviewRunContext = createContext<ReviewRun | null>(null);

/** Null outside a project page. */
export function useReviewRun(): ReviewRun | null {
    return useContext(ReviewRunContext);
}
