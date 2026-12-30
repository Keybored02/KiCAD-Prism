import { useState } from "react";
import { Download, GitCommitHorizontal, Loader2, Square } from "lucide-react";
import { toast } from "sonner";

import { PipelineSteps } from "@/components/release-studio/pipeline-steps";
import { downloadFile } from "@/components/release-studio/api";
import type { PipelineStep } from "@/components/release-studio/types";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { cancelPrismJob } from "@/lib/jobs";
import { cn } from "@/lib/utils";

import { commitRun } from "./api";
import { SyncProblemAlert } from "./sync-problem";
import type { RunResult } from "./types";
import { jobActive, useJob, type WatchedJob } from "./use-job";

const NO_STEPS: PipelineStep[] = [];

/** A run, while it goes and after: its steps with their logs, then its files. */
export function WorkflowRun({ projectId, jobId, name, canRun, onEnd, onCommitted }: {
    projectId: string;
    jobId: string;
    name: string;
    canRun: boolean;
    onEnd: () => void;
    /** Its files are in a new commit. */
    onCommitted?: () => void;
}) {
    const run = useJob(jobId, onEnd);
    const [opened, setOpened] = useState<string | null | undefined>(undefined);
    const [askedCommit, setAskedCommit] = useState<string | null>(null);
    const { job, logs } = run;
    const active = jobActive(run);
    const result = (job?.result_metadata ?? {}) as RunResult;
    const steps = settled(job?.pipeline?.jobs[0]?.steps ?? NO_STEPS, active);
    // Until someone opens a step, the one that failed is open.
    const open = opened === undefined ? steps.find((step) => step.status === "failure")?.id ?? null : opened;
    const failedSteps = job?.status === "completed" && steps.some((step) => step.status === "failure");
    const failure = run.error ?? (job?.status === "failed" ? job.error_message : "");

    return (
        <section aria-label={name} className="overflow-hidden rounded-md border bg-muted/30">
            <div className="flex h-10 items-center gap-2 border-b px-3">
                <Heading level="group" className="flex-1 truncate">{name}</Heading>
                {active && canRun && <CancelButton jobId={jobId} />}
                <RunStatus run={run} failedSteps={failedSteps} />
            </div>
            {failure && (
                <div className={cn("p-3", (steps.length > 0 || job?.kind !== "workflow_run") && "pb-0")}>
                    <Alert variant="destructive"><AlertDescription>{failure}</AlertDescription></Alert>
                </div>
            )}
            <div className="p-3 pb-0 empty:hidden"><SyncProblemAlert job={job} /></div>
            {steps.length > 0 ? (
                <div className="p-3"><PipelineSteps steps={steps} openStep={open} onOpenStep={setOpened} /></div>
            ) : job?.kind === "workflow_run" ? (
                // Before the first step there is no log to read, only what Prism is doing.
                <p className="p-3 text-sm text-muted-foreground empty:hidden">{failure ? "" : job.message}</p>
            ) : (
                <pre aria-label="Workflow log" className="themed-scrollbar h-96 overflow-auto whitespace-pre-wrap break-all p-3 font-mono text-xs leading-5">
                    {logs.join("\n")}
                </pre>
            )}
            {steps.length > 0 && job?.status === "completed" && (
                <RunFiles
                    key={askedCommit ?? result.commit_job_id ?? "none"}
                    projectId={projectId}
                    jobId={jobId}
                    name={name}
                    message={job.message}
                    files={result.file_count ?? 0}
                    commitJob={askedCommit ?? result.commit_job_id ?? null}
                    canCommit={canRun && !result.trial}
                    changes={result.changes ?? null}
                    onCommit={setAskedCommit}
                    onCommitted={onCommitted}
                />
            )}
        </section>
    );
}

/** A run that was stopped leaves the step it was on, and the ones after, without an end. */
function settled(steps: PipelineStep[], active: boolean): PipelineStep[] {
    if (active) return steps;
    return steps.map((step) => (step.status === "in_progress" || step.status === "queued" ? { ...step, status: "cancelled" } : step));
}

function RunStatus({ run, failedSteps = false }: { run: WatchedJob; failedSteps?: boolean }) {
    const status = run.error ? "failed" : run.job?.status;
    if (status === "completed" && failedSteps) return <Badge variant="warning">Some steps failed</Badge>;
    if (status === "completed") return <Badge variant="success">Completed</Badge>;
    if (status === "failed") return <Badge variant="destructive">Failed</Badge>;
    if (status === "cancelled") return <Badge variant="secondary">Cancelled</Badge>;
    return (
        <span role="status" title={run.job?.message}>
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden />
            <span className="sr-only">Running</span>
        </span>
    );
}

function CancelButton({ jobId }: { jobId: string }) {
    const [asked, setAsked] = useState(false);
    const cancel = async () => {
        setAsked(true);
        try {
            await cancelPrismJob(jobId);
        } catch (error) {
            setAsked(false);
            toast.error(error instanceof Error ? error.message : "Could not cancel the run");
        }
    };
    return (
        <Button variant="ghost" size="icon-sm" aria-label="Cancel run" title="Cancel run" disabled={asked} onClick={() => void cancel()}>
            <Square className="h-3 w-3 fill-current" />
        </Button>
    );
}

/** What became of a run's files, and what can still be done with them. */
function RunFiles({ projectId, jobId, name, message, files, commitJob, canCommit, changes, onCommit, onCommitted }: {
    projectId: string;
    jobId: string;
    name: string;
    message: string;
    files: number;
    commitJob: string | null;
    canCommit: boolean;
    /** The files that differ when the run was done twice. */
    changes: string[] | null;
    onCommit: (jobId: string) => void;
    onCommitted?: () => void;
}) {
    const commit = useJob(commitJob, onCommitted);
    const [busy, setBusy] = useState(false);
    const committing = commitJob !== null && jobActive(commit);
    const committed = commit.job?.status === "completed";
    const failure = commit.error ?? (commit.job?.status === "failed" ? commit.job.error_message : "");
    const attempt = async (action: () => Promise<void>, fallback: string) => {
        setBusy(true);
        try {
            await action();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : fallback);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="flex flex-wrap items-center gap-2 border-t p-3 text-sm">
            <p className="min-w-0 flex-1 break-words" role="status">
                {failure || (committed ? commit.job?.message : committing ? "Committing the files" : message)}
                {changes && (
                    <span className="block text-muted-foreground">
                        {changes.length > 0 ? `Different in the second run: ${changes.join(", ")}` : "The second run made the same files"}
                    </span>
                )}
            </p>
            {committing && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden />}
            {files > 0 && (
                <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void attempt(() => downloadFile(`/api/jobs/${encodeURIComponent(jobId)}/artifact`, `${name}.zip`), "Download failed")}
                >
                    <Download />
                    Download
                </Button>
            )}
            {files > 0 && canCommit && !committing && !committed && (
                <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void attempt(async () => onCommit(await commitRun(projectId, jobId)), "Could not commit the files")}
                >
                    <GitCommitHorizontal />
                    Commit
                </Button>
            )}
        </div>
    );
}
