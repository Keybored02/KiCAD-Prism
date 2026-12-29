import { useEffect, useState, type ComponentType } from "react";
import { FileText, Image as ImageIcon, Loader2, Package } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Heading } from "@/components/ui/heading";
import { fetchApi, readApiError } from "@/lib/api";
import { watchPrismJob } from "@/lib/jobs";
import type { User } from "@/types/auth";

interface WorkflowJobResponse {
    job_id: string;
}

const WORKFLOW_NAMES = {
    design: "Design Outputs",
    manufacturing: "Manufacturing Outputs",
    render: "3D Renders",
};

type WorkflowType = keyof typeof WORKFLOW_NAMES;

/** Run the project's design, manufacturing and render workflows and follow their logs. */
export function WorkflowsPanel({ projectId, user, canRun }: { projectId: string, user: User | null, canRun: boolean }) {
    const [runningJob, setRunningJob] = useState<{ id: string, type: WorkflowType } | null>(null);
    const [logs, setLogs] = useState<string[]>([]);
    const [status, setStatus] = useState<string>("idle");

    useEffect(() => {
        if (!runningJob) return;
        const controller = new AbortController();
        void watchPrismJob(runningJob.id, {
            signal: controller.signal,
            includeLogs: true,
            onUpdate: (job, nextLogs) => {
                setLogs(nextLogs);
                setStatus(job.status);
            },
        }).catch((error: unknown) => {
            if (error instanceof DOMException && error.name === "AbortError") return;
            setStatus("failed");
            setLogs((current) => [
                ...current,
                error instanceof Error ? error.message : "Failed to poll workflow",
            ]);
        });
        return () => controller.abort();
    }, [runningJob]);

    const runWorkflow = async (type: WorkflowType) => {
        if (!canRun) {
            toast.error("Your role does not allow you to run workflows.");
            return;
        }
        setLogs([]);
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

    return (
        <div className="max-w-5xl">
            <Heading as="h2" level="section" className="mb-4">Workflows</Heading>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
                <WorkflowCard
                    title={WORKFLOW_NAMES.design}
                    desc="Schematics, netlists and BOMs"
                    icon={FileText}
                    onClick={() => runWorkflow("design")}
                    disabled={status === "running" || !canRun}
                />
                <WorkflowCard
                    title={WORKFLOW_NAMES.manufacturing}
                    desc="Gerbers, drill files and part positions"
                    icon={Package}
                    onClick={() => runWorkflow("manufacturing")}
                    disabled={status === "running" || !canRun}
                />
                <WorkflowCard
                    title={WORKFLOW_NAMES.render}
                    desc="Ray-traced images of the board"
                    icon={ImageIcon}
                    onClick={() => runWorkflow("render")}
                    disabled={status === "running" || !canRun}
                />
            </div>

            {runningJob && <WorkflowLog name={WORKFLOW_NAMES[runningJob.type]} status={status} lines={logs} />}
        </div>
    );
}

function WorkflowLog({ name, status, lines }: { name: string; status: string; lines: string[] }) {
    return (
        <div className="overflow-hidden rounded-md border bg-muted/30">
            <div className="flex h-10 items-center justify-between gap-2 border-b px-3">
                <Heading level="group">{name}</Heading>
                <WorkflowStatus status={status} />
            </div>
            <pre aria-label="Workflow log" className="themed-scrollbar h-96 overflow-auto whitespace-pre-wrap break-all p-3 font-mono text-xs leading-5">
                {lines.join("\n")}
            </pre>
        </div>
    );
}

function WorkflowStatus({ status }: { status: string }) {
    if (status === "completed") return <Badge variant="success">Completed</Badge>;
    if (status === "failed") return <Badge variant="destructive">Failed</Badge>;
    if (status === "cancelled") return <Badge variant="outline">Cancelled</Badge>;
    return (
        <span role="status">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden />
            <span className="sr-only">Running</span>
        </span>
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
            <Heading level="group" className="mb-1">{title}</Heading>
            <p className="text-sm text-muted-foreground">{desc}</p>
        </button>
    );
}
