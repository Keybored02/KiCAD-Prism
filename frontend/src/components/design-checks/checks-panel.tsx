import { Loader2 } from "lucide-react";

import type { CheckKind, Violation } from "./check-data";
import { CheckRun } from "./check-run";
import { ChecksBrowser } from "./checks-browser";
import { useDesignChecks } from "./use-design-checks";

/** The ERC beside the schematic, the DRC beside the board: the list stays open while a violation is on screen. */
export function ChecksPanel({ projectId, commit, kind, selected, onShow }: {
    projectId: string;
    commit: string | null;
    kind: CheckKind;
    selected: Violation | null;
    onShow: (violation: Violation) => void;
}) {
    const state = useDesignChecks(projectId, commit);
    if (state.documentsLoading) return <Loader2 className="m-4 size-4 animate-spin" role="status" aria-label="Loading design checks" />;
    if (!state.kinds.includes(kind)) return <p className="p-4 text-sm text-muted-foreground">{kind.toUpperCase()} unavailable</p>;
    const reported = state.checks?.kinds.includes(kind);
    return (
        <div className="themed-scrollbar h-full overflow-y-auto p-2 text-sm">
            {state.checks && <ChecksBrowser projectId={projectId} checks={state.checks} kind={kind} selected={selected} onShow={onShow} />}
            {!reported && <div className="flex flex-wrap items-center gap-2 p-2"><CheckRun state={state} /></div>}
        </div>
    );
}
