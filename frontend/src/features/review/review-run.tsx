import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";

import { fetchJson } from "@/lib/api";
import { usePoll } from "@/lib/server-state";
import type { Comment } from "@/types/comments";

import { ReviewRunContext, type ReviewAuthor, type ReviewRun } from "./review-run-context";
import { readReviewFilters, reviewListParams, reviewQuery, reviewThreadParams, type ReviewFilters } from "./review-url";

const PAGE_SIZE = 50;
/** The most one request may ask for. */
const MAX_LIMIT = 200;
const REFRESH_MS = 30_000;

interface ReviewPage {
    threads: Comment[];
    total: number;
    authors: ReviewAuthor[];
    issues: boolean;
    nextCursor?: string;
}

interface LoadedList extends ReviewPage {
    /** Which project and filters it answers. */
    key: string;
}

const NOTHING: LoadedList = { key: "", threads: [], total: 0, authors: [], issues: false };
const message = (error: unknown) => (error instanceof Error ? error.message : "Failed to load the review");

/** Holds the review list for a project page, so the thread open on the design knows the next one. */
export function ReviewRunProvider({ projectId, listOpen, children }: {
    projectId: string;
    /** The Review section is on screen: the list is read again and kept up to date. */
    listOpen: boolean;
    children: ReactNode;
}) {
    const [searchParams, setSearchParams] = useSearchParams();
    const filters = useMemo(() => readReviewFilters(searchParams), [searchParams]);
    const openId = searchParams.get("comment");
    const reviewing = !listOpen && Boolean(openId) && searchParams.has("review");
    const query = reviewQuery(filters);
    const key = `${projectId}?${query}`;

    const [list, setList] = useState<LoadedList>(NOTHING);
    const [failure, setFailure] = useState<{ key: string; text: string } | null>(null);
    const [loadingMore, setLoadingMore] = useState(false);
    const latest = useRef(list);
    useEffect(() => {
        latest.current = list;
    }, [list]);

    const read = useCallback((page: { limit: number; cursor?: string }, signal?: AbortSignal) => {
        const params = new URLSearchParams(query);
        params.set("limit", String(page.limit));
        if (page.cursor) params.set("cursor", page.cursor);
        return fetchJson<ReviewPage>(
            `/api/projects/${encodeURIComponent(projectId)}/review-threads?${params}`,
            { signal },
            "Failed to load the review",
        );
    }, [projectId, query]);

    const refresh = useCallback(async (signal: AbortSignal) => {
        const shown = latest.current.key === key ? latest.current.threads.length : 0;
        const page = await read({ limit: Math.min(Math.max(shown, PAGE_SIZE), MAX_LIMIT) }, signal);
        if (signal.aborted) return;
        setList({ key, ...page });
        setFailure(null);
    }, [key, read]);
    const fail = useCallback((error: unknown) => setFailure({ key, text: message(error) }), [key]);

    // Read on every visit to the list. With a thread open, only when there is no list yet (the page was reloaded).
    const [attempt, setAttempt] = useState(0);
    const missing = reviewing && list.key !== key;
    const wanted = listOpen || missing;
    useEffect(() => {
        if (!wanted) return;
        const controller = new AbortController();
        refresh(controller.signal).catch((error: unknown) => {
            if (!controller.signal.aborted) fail(error);
        });
        return () => controller.abort();
    }, [wanted, refresh, fail, attempt]);
    // A list longer than one request is left as it is: reading it again would cut it short.
    usePoll(listOpen && list.threads.length <= MAX_LIMIT, refresh, { intervalMs: REFRESH_MS, onError: fail });

    const current = list.key === key ? list : NOTHING;
    // The project's, whatever the filters: the menu stays while the list for other filters loads.
    const issues = list.key.startsWith(`${projectId}?`) && Boolean(list.issues);
    const { threads, nextCursor } = current;
    const error = failure?.key === key ? failure.text : null;

    const readMore = useCallback(async (): Promise<Comment[]> => {
        if (!nextCursor) return [];
        setLoadingMore(true);
        try {
            const page = await read({ limit: PAGE_SIZE, cursor: nextCursor });
            // Dropped if the list was read again meanwhile.
            setList((now) => (now.key === key && now.nextCursor === nextCursor
                ? { ...now, threads: [...now.threads, ...page.threads], nextCursor: page.nextCursor }
                : now));
            setFailure(null);
            return page.threads;
        } catch (caught) {
            fail(caught);
            return [];
        } finally {
            setLoadingMore(false);
        }
    }, [fail, key, nextCursor, read]);

    const index = useMemo(() => threads.findIndex((thread) => thread.id === openId), [openId, threads]);

    const run = useMemo<ReviewRun>(() => {
        // Stepping replaces the entry, so Back returns to the list and not through every thread.
        const show = (thread: Comment, replace: boolean) => setSearchParams(
            (params) => reviewThreadParams(params, thread, filters), { replace },
        );
        return {
            filters,
            setFilters: (next: ReviewFilters) => setSearchParams((params) => reviewListParams(params, next), { replace: true }),
            threads,
            total: Math.max(current.total, threads.length),
            authors: current.authors,
            issues,
            loading: current.key !== key && !error,
            error,
            refresh: () => setAttempt((count) => count + 1),
            hasMore: Boolean(nextCursor),
            loadingMore,
            loadMore: async () => {
                await readMore();
            },
            index,
            reviewing,
            open: (thread) => show(thread, false),
            step: async (by) => {
                const target = threads[index + by] ?? (by === 1 ? (await readMore())[0] : undefined);
                if (target) show(target, true);
            },
            backToList: () => setSearchParams((params) => reviewListParams(params, filters)),
        };
    }, [current, error, filters, index, issues, key, loadingMore, nextCursor, readMore, reviewing, setSearchParams, threads]);

    return <ReviewRunContext.Provider value={run}>{children}</ReviewRunContext.Provider>;
}
