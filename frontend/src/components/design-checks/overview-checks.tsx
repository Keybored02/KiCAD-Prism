import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { rulesOf, type CheckKind } from "./check-data";
import { CheckRun } from "./check-run";
import { ChecksBrowser } from "./checks-browser";
import { SeverityCounts } from "./severity-counts";
import { useDesignChecks } from "./use-design-checks";

/** KiCad's ERC and DRC at the revision on screen: the counts, or a button to run them. */
export function OverviewChecks({ projectId, commit }: { projectId: string; commit: string | null }) {
    const state = useDesignChecks(projectId, commit);
    const [opened, setOpened] = useState<CheckKind | null>(null);
    const { checks } = state;
    if (!state.kinds.length) return null;
    return (
        <div role="group" aria-label="Design checks" className="ml-auto flex flex-wrap items-center gap-2">
            {checks?.kinds.map((kind) => (
                <Button key={kind} variant="outline" size="sm" className="text-foreground" onClick={() => setOpened(kind)}>
                    {kind.toUpperCase()}
                    <SeverityCounts rules={rulesOf(checks, kind)} />
                </Button>
            ))}
            <CheckRun state={state} />
            {checks && opened && (
                <Dialog open onOpenChange={(open) => !open && setOpened(null)}>
                    <DialogContent className="flex max-h-[85vh] max-w-3xl flex-col">
                        <DialogHeader>
                            <DialogTitle>Design checks</DialogTitle>
                            <DialogDescription>A violation opens in Visualizers, marked where it is.</DialogDescription>
                        </DialogHeader>
                        <div className="themed-scrollbar min-h-0 overflow-y-auto">
                            <ChecksBrowser projectId={projectId} checks={checks} kind={opened} onKind={setOpened} onShow={() => setOpened(null)} />
                        </div>
                    </DialogContent>
                </Dialog>
            )}
        </div>
    );
}
