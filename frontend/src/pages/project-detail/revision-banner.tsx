import { GitBranch, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { AlertStrip } from "@/components/ui/alert";

import type { ProjectSectionInfo } from "./project-sections";

/**
 * A slim row saying the page shows a pinned commit or another branch, with the
 * way back. In a section that works on something else, it says on what.
 */
export function RevisionBanner({ section, commit, branchRef, branchHash, commitsBehind, onReset }: {
    section: ProjectSectionInfo;
    /** The pinned commit, when viewing one. */
    commit: string | null;
    /** The branch being viewed (its ref), when one was chosen. */
    branchRef: string | null;
    branchHash: string | null;
    commitsBehind: number;
    onReset: () => void;
}) {
    const selected = commit ? `commit ${commit.substring(0, 7)}` : `branch ${branchRef}`;
    const other = section.revision === "own" ? `${section.label} ${section.uses}` : null;
    return (
        <AlertStrip variant="warning" role="status" className="justify-between">
            <div className="flex min-w-0 items-center gap-2">
                <GitBranch className="h-3.5 w-3.5 shrink-0 text-warning" />
                {other ? (
                    <span className="font-medium">{other}, not {selected}</span>
                ) : (
                    <span className="font-medium">
                        Viewing {selected}
                        {branchHash ? <span className="ml-2 text-muted-foreground">@ {branchHash}</span> : null}
                        {commit && commitsBehind > 0 ? (
                            <span className="ml-2 text-muted-foreground">
                                ({commitsBehind} {commitsBehind === 1 ? "commit" : "commits"} behind latest)
                            </span>
                        ) : null}
                    </span>
                )}
            </div>
            <Button variant="outline" size="xs" onClick={onReset}>
                <RotateCcw />
                {commit && branchRef ? "Return to Branch Head" : "Return to Current Checkout"}
            </Button>
        </AlertStrip>
    );
}
