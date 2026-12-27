import { useCallback, useState } from "react";

/** A reply box as its thread closed: whether it was open, and the text in it. */
export interface ThreadDraft {
    open: boolean;
    text: string;
}

/** The drafts of a list of threads. Only one thread is open at a time, so its box is kept here while it is closed. */
export type ThreadDrafts = Map<string, ThreadDraft>;

/** Which thread of a list is open: the one the page asked for last, or the one the reader picked since. */
export function useOpenThread(requested: string | null) {
    const [state, setState] = useState({ id: requested, requested });
    if (state.requested !== requested) setState({ id: requested ?? state.id, requested });
    const [drafts] = useState<ThreadDrafts>(() => new Map());
    const setOpenId = useCallback((id: string | null) => setState((current) => ({ ...current, id })), []);
    return { openId: state.id, setOpenId, drafts };
}
