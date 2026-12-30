import { useEffect, useState } from "react";

import { fetchJson } from "@/lib/api";

interface Answer<T> {
    data?: T;
    error?: string;
}

export interface CachedFetch<T> extends Answer<T> {
    /** The address the answer came from: the last one, while another loads. */
    url: string | null;
    busy: boolean;
    /** Asks the current address again, after an error. */
    retry: () => void;
}

/**
 * Reads `url`, and keeps every answer while the component is mounted: going back
 * to an address shows it at once. Until a new address answers, the last answer
 * stays. An error is asked again the next time. Nothing is read without a `url`,
 * or while the component is not `active`.
 */
export function useCachedFetch<T>(url: string | null, failure: string, active = true): CachedFetch<T> {
    const [answers, setAnswers] = useState<Record<string, Answer<T>>>({});
    const [shown, setShown] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);
    const answered = url !== null && url in answers;
    if (answered && shown !== url) setShown(url);
    const have = url !== null && answers[url]?.data !== undefined;

    useEffect(() => {
        if (url === null || have || !active) return;
        const controller = new AbortController();
        const answer = (value: Answer<T>) => {
            if (!controller.signal.aborted) setAnswers((current) => ({ ...current, [url]: value }));
        };
        fetchJson<T>(url, { signal: controller.signal }, failure).then(
            (data) => answer({ data }),
            (error: unknown) => answer({ error: error instanceof Error ? error.message : failure }),
        );
        return () => controller.abort();
    }, [url, have, failure, active, attempt]);

    const from = answered ? url : shown;
    const retry = () => {
        setAnswers((current) => Object.fromEntries(Object.entries(current).filter(([address]) => address !== url)));
        setAttempt((count) => count + 1);
    };
    return { ...(from === null ? {} : answers[from]), url: from, busy: url !== null && !answered, retry };
}
