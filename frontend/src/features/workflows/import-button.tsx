import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

import { importWorkflow } from "./api";
import { freeName } from "./names";
import type { Workflow } from "./types";

/** Adds a workflow from a file that Export wrote, here or on another Prism. */
export function ImportButton({ projectId, workflows, onImported }: {
    projectId: string;
    workflows: readonly Workflow[];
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
            <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
                <Upload />
                Import
            </Button>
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
