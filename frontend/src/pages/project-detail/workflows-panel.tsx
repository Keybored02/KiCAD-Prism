import { useEffect, useState, type ComponentType } from "react";
import { Box, FileText, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { fetchApi, readApiError } from "@/lib/api";
import { watchPrismJob, type PrismJobStatus } from "@/lib/jobs";
import { invalidateServerState } from "@/lib/server-state";
import { outputOriginsKey } from "@/components/output-provenance";
import type { User } from "@/types/auth";

import { projectBranchesKey } from "./project-branches";

interface WorkflowJobResponse {
    job_id: string;
}

type SyncProblem = {
    /** The commit that holds the generated files, when it was made. */
    commit: string;
    reason: string;
};

/** Why a completed workflow left its files off the remote. The job itself reports this only as a warning. */
function syncProblem(job: PrismJobStatus): SyncProblem | null {
    const result = job.result_metadata as { generated_commit?: string; warnings?: string[] } | undefined;
    if (job.status !== "completed" || !result?.warnings?.length) return null;
    return {
        commit: result.generated_commit ?? "",
        reason: result.warnings.join("\n").replace(/^Git sync warning: /gm, ""),
    };
}

/** Run the project's design, manufacturing and render workflows and follow their logs. */
export function WorkflowsPanel({ projectId, user, canRun, checkoutBranch }: {
    projectId: string;
    user: User | null;
    canRun: boolean;
    /** The branch Prism has checked out, when it is known. */
    checkoutBranch: string | null;
}) {
    const [runningJob, setRunningJob] = useState<{ id: string, type: string } | null>(null);
    const [logs, setLogs] = useState<string[]>([]);
    const [status, setStatus] = useState<string>("idle");
    const [problem, setProblem] = useState<SyncProblem | null>(null);

    useEffect(() => {
        if (!runningJob) return;
        const controller = new AbortController();
        void watchPrismJob(runningJob.id, {
            signal: controller.signal,
            includeLogs: true,
            onUpdate: (job, nextLogs) => {
                setLogs(nextLogs);
                setStatus(job.status);
                setProblem(syncProblem(job));
            },
        }).then((job) => {
            if (job.status !== "completed") return;
            // The run can have moved the branch: Assets Portal shows its files from there.
            void invalidateServerState(outputOriginsKey(projectId));
            void invalidateServerState(projectBranchesKey(projectId));
        }).catch((error: unknown) => {
            if (error instanceof DOMException && error.name === "AbortError") return;
            setStatus("failed");
            setLogs((current) => [
                ...current,
                error instanceof Error ? error.message : "Failed to poll workflow",
            ]);
        });
        return () => controller.abort();
    }, [runningJob, projectId]);

    const runWorkflow = async (type: string) => {
        if (!canRun) {
            toast.error("Your role does not allow you to run workflows.");
            return;
        }
        setLogs([]);
        setProblem(null);
        setStatus("running");
        try {
            const res = await fetchApi(`/api/projects/${projectId}/workflows`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    type,
                    author: user?.name || "anonymous"
                })
            });

            if (res.ok) {
                const data = (await res.json()) as WorkflowJobResponse;
                setRunningJob({ id: data.job_id, type });
            } else {
                const message = await readApiError(res, "Failed to start workflow");
                toast.error(message);
                setStatus("idle");
            }
        } catch (e) {
            const message = e instanceof Error ? e.message : "Failed to start workflow";
            toast.error(message);
            setStatus("idle");
        }
    };

    // Log lines arrive as whole-array snapshots from the job poller; position
    // is their only stable identity, and the array is replaced (not appended)
    // on every update, so index-based reconciliation is exact here.
    const logRows = logs.map((log, i) => (
        // react-doctor-disable-next-line react-doctor/no-array-index-as-key
        <div key={i} className="break-all whitespace-pre-wrap">{log}</div>
    ));

    return (
        <div className="max-w-5xl">
            <h2 className="text-2xl font-bold">Workflows</h2>
            <p className="mb-6 mt-1 text-sm text-muted-foreground">
                Workflows run on {checkoutBranch
                    ? <>the checkout of <span className="font-medium text-foreground">{checkoutBranch}</span></>
                    : "Prism's checkout"}.
                {" "}The files they generate are committed there and pushed to the remote.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
                <WorkflowCard
                    title="Design Outputs"
                    desc="Generate Schematics, Netlists, and BOMs."
                    icon={FileText}
                    onClick={() => runWorkflow("design")}
                    disabled={status === "running" || !canRun}
                />
                <WorkflowCard
                    title="Manufacturing Outputs"
                    desc="Generate Gerbers, Drill Files, and Pick & Place."
                    icon={Box}
                    onClick={() => runWorkflow("manufacturing")}
                    disabled={status === "running" || !canRun}
                />
                <WorkflowCard
                    title="3D Renders"
                    desc="Generate Ray-Traced Renders of the PCB."
                    icon={Box}
                    onClick={() => runWorkflow("render")}
                    disabled={status === "running" || !canRun}
                />
            </div>

            {problem && <SyncProblemAlert problem={problem} />}

            {/* Terminal / Logs Area */}
            {runningJob && (
                <div className="bg-zinc-950 rounded-lg border border-zinc-800 p-4 font-mono text-xs md:text-sm h-96 overflow-auto shadow-inner text-zinc-300">
                    <div className="flex items-center justify-between mb-2 text-zinc-500 border-b border-zinc-800 pb-2">
                        <span>Job: {runningJob.type.toUpperCase()} ({status})</span>
                        {status === 'running' && <span className="animate-pulse text-warning">Running...</span>}
                        {status === 'completed' && <span className="text-success">Completed</span>}
                        {status === 'failed' && <span className="text-destructive">Failed</span>}
                    </div>
                    <div className="space-y-1">
                        {logRows}
                        {logs.length === 0 && <span className="text-zinc-600">Initializing...</span>}
                    </div>
                </div>
            )}
        </div>
    );
}

function SyncProblemAlert({ problem }: { problem: SyncProblem }) {
    return (
        <Alert variant="warning" className="mb-6">
            <TriangleAlert />
            <AlertTitle>{problem.commit ? "The generated files were not pushed" : "The generated files were not committed"}</AlertTitle>
            <AlertDescription>
                <p>
                    {problem.commit
                        ? `They are in commit ${problem.commit.substring(0, 7)}, only in Prism's copy of the repository.`
                        : "They are only in Prism's copy of the repository."}
                </p>
                <p className="whitespace-pre-wrap break-all font-mono">{problem.reason}</p>
            </AlertDescription>
        </Alert>
    );
}

interface WorkflowCardProps {
    title: string;
    desc: string;
    icon: ComponentType<{ className?: string }>;
    onClick: () => void;
    disabled: boolean;
}

function WorkflowCard({ title, desc, icon: Icon, onClick, disabled }: WorkflowCardProps) {
    return (
        <button
            onClick={onClick}
            disabled={disabled}
            className="flex flex-col items-start p-6 rounded-lg border bg-card text-card-foreground shadow-sm hover:border-primary/50 transition-colors text-left disabled:opacity-50 disabled:cursor-not-allowed"
        >
            <div className="p-2 bg-primary/10 rounded-md mb-4 text-primary">
                <Icon className="h-6 w-6" />
            </div>
            <h3 className="font-semibold mb-1">{title}</h3>
            <p className="text-sm text-muted-foreground">{desc}</p>
        </button>
    );
}
