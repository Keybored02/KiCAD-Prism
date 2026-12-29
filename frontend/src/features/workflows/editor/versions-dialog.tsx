import { useState } from "react";

import { Button } from "@/components/ui/button";
import { formatCommentTimestamp } from "@/components/comment-date";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { useServerState } from "@/lib/server-state";
import { cn } from "@/lib/utils";

import { listVersions, readVersion } from "../api";
import type { Workflow, WorkflowDefinition } from "../types";
import { changes } from "./changes";

/** The saved versions of a workflow, and how each differs from what is in the editor. */
export function VersionsDialog({ projectId, workflow, draft, readOnly, onOpen, onClose }: {
    projectId: string;
    workflow: Workflow;
    draft: WorkflowDefinition;
    readOnly: boolean;
    onOpen: (definition: WorkflowDefinition) => void;
    onClose: () => void;
}) {
    const [version, setVersion] = useState(workflow.version);
    const key = ["project", projectId, "workflow-versions", workflow.id, workflow.version] as const;
    const list = useServerState(key, (signal) => listVersions(projectId, workflow, signal));
    const read = useServerState([...key, version], (signal) => readVersion(projectId, workflow, version, signal));
    const differences = read.data ? changes(read.data, draft) : [];

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="sm:max-w-3xl">
                <DialogHeader>
                    <DialogTitle>Versions</DialogTitle>
                    <DialogDescription className="sr-only">Saved versions of {workflow.definition.name}</DialogDescription>
                </DialogHeader>
                <div className="grid gap-4 sm:grid-cols-[15rem_minmax(0,1fr)]">
                    <div className="themed-scrollbar flex max-h-96 flex-col gap-px overflow-y-auto">
                        {list.error && <LoadError error={list.error.message} onRetry={() => void list.refresh()} />}
                        {list.loading && <LoadingState label="Loading versions" />}
                        {list.data?.map((item) => (
                            <button
                                key={item.version}
                                type="button"
                                aria-current={item.version === version ? "true" : undefined}
                                onClick={() => setVersion(item.version)}
                                className={cn(
                                    "rounded px-2 py-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                                    item.version === version ? "bg-muted font-medium" : "hover:bg-muted/40",
                                )}
                            >
                                <span className="block truncate">{item.version}{item.default ? " Prism's version" : ""}</span>
                                <span className="block truncate text-xs font-normal text-muted-foreground" title={item.created_by}>
                                    {[formatCommentTimestamp(item.created_at), item.created_by].filter(Boolean).join(" · ")}
                                </span>
                            </button>
                        ))}
                    </div>
                    <div className="themed-scrollbar max-h-96 space-y-3 overflow-y-auto">
                        {read.error && <LoadError error={read.error.message} onRetry={() => void read.refresh()} />}
                        {read.loading && <LoadingState label="Loading the version" />}
                        {read.data && differences.length === 0 && <p className="text-sm text-muted-foreground">Same as in the editor</p>}
                        {differences.map(({ what, before, after }) => (
                            <div key={`${what}:${before}:${after}`} className="space-y-1 text-xs">
                                <p className="font-medium">{what}</p>
                                {before !== undefined && <Side sign="-" label={`Version ${version}`} text={before} className="bg-destructive/10" />}
                                {after !== undefined && <Side sign="+" label="Editor" text={after} className="bg-success/10" />}
                            </div>
                        ))}
                    </div>
                </div>
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose}>Close</Button>
                    {!readOnly && (
                        <Button
                            type="button"
                            disabled={differences.length === 0}
                            onClick={() => { if (read.data) onOpen(read.data); }}
                        >
                            Open version {version} in the editor
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

function Side({ sign, label, text, className }: { sign: string; label: string; text: string; className: string }) {
    return (
        <p title={label} className={cn("flex gap-2 rounded px-2 py-1 font-mono", className)}>
            <span aria-label={label}>{sign}</span>
            <span className="min-w-0 whitespace-pre-wrap break-all">{text}</span>
        </p>
    );
}
