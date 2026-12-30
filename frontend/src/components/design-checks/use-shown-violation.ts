import { useEffect, useRef, type Dispatch } from "react";
import { useSearchParams } from "react-router-dom";

import type { EcadViewerPair } from "@/lib/ecad-viewer";
import { useServerState } from "@/lib/server-state";

import type { ViewerModeInput, ViewerRightRailTab } from "../viewer-modes";
import { readChecks } from "./check-data";

/**
 * The violation that `?check=` names. It is on screen while the checks are:
 * opening one opens them, and closing them takes it off the design and the URL.
 */
export function useShownViolation({ enabled, projectId, commit, rail, dispatch, viewers }: {
    /** False when the project has its checks off. */
    enabled: boolean;
    projectId: string;
    commit: string | null;
    rail: ViewerRightRailTab | null;
    dispatch: Dispatch<ViewerModeInput>;
    viewers: EcadViewerPair;
}) {
    const [params, setParams] = useSearchParams();
    const id = enabled ? params.get("check") : null;
    const read = useServerState(
        id ? ["project", projectId, "design-check", commit, id] : null,
        (signal) => readChecks(projectId, commit, { id: id ?? "", limit: "1" }, signal),
    );
    const before = useRef({ id, rail });
    useEffect(() => {
        const last = before.current;
        before.current = { id, rail };
        if (!id) return;
        if (id !== last.id) {
            dispatch({ type: "rail", tab: "checks" });
        } else if (last.rail === "checks" && rail !== "checks") {
            setParams((current) => {
                const next = new URLSearchParams(current);
                next.delete("check");
                return next;
            }, { replace: true });
        }
    }, [dispatch, id, rail, setParams]);
    useEffect(() => {
        if (id) return;
        viewers.sch.element?.clearIssue?.();
        viewers.pcb.element?.clearIssue?.();
    }, [id, viewers]);
    return { violation: (id && read.data?.violations[0]) || null, loading: Boolean(id) && read.loading };
}
