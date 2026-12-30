import { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { importWorkflow, uploadFile } from "./api";
import { STARTERS, type Starter } from "./editor/starters";
import { freeName } from "./names";
import type { Workflow, WorkflowDefinition } from "./types";

/** Start a workflow in the editor, or add one from a file that Export wrote, here or on another Prism. */
export function NewWorkflowButton({ projectId, workflows, onNew, onImported }: {
    projectId: string;
    workflows: readonly Workflow[];
    onNew: (definition: WorkflowDefinition) => void;
    onImported: () => Promise<void>;
}) {
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);

    const add = async (file: File) => {
        setBusy(true);
        try {
            const exported = await readExport(file);
            const { definition } = await importWorkflow(projectId, exported, freeName(exported.workflow.name, workflows));
            toast.success(`${definition.name} imported`);
            await onImported();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not import the workflow");
        } finally {
            setBusy(false);
        }
    };

    const start = async ({ label, make, files = {} }: Starter) => {
        setBusy(true);
        try {
            const uploaded = await Promise.all(Object.entries(files).map(([name, text]) => uploadFile(projectId, new File([text], name))));
            const definition = make(freeName(label === "Empty" ? "New workflow" : label, workflows));
            onNew({ ...definition, files: uploaded.map(({ name, sha256 }) => ({ name, sha256 })) });
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not start the workflow");
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <input
                ref={input}
                type="file"
                accept=".json,application/json"
                className="sr-only"
                tabIndex={-1}
                aria-label="Workflow file"
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = ""; // The same file can be chosen again.
                    if (file) void add(file);
                }}
            />
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" disabled={busy}>
                        <Plus />
                        New workflow
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                    {STARTERS.map((starter) => (
                        <DropdownMenuItem key={starter.label} onSelect={() => void start(starter)}>
                            {starter.label}
                        </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => input.current?.click()}>
                        Import a file
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
        </>
    );
}

async function readExport(file: File): Promise<{ workflow: { name: string } }> {
    let content: unknown;
    try {
        content = JSON.parse(await file.text());
    } catch {
        content = null;
    }
    const workflow = (content as { workflow?: { name?: unknown } } | null)?.workflow;
    if (typeof workflow?.name !== "string") throw new Error(`${file.name} isn't a workflow exported from Prism`);
    return content as { workflow: { name: string } };
}
