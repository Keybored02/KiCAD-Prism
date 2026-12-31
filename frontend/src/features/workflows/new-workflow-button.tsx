import { useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { uploadFile } from "./api";
import { STARTERS, type Starter } from "./editor/starters";
import { freeName } from "./names";
import type { Workflow, WorkflowDefinition } from "./types";

/** Start a workflow in the editor, empty or from one that works as it is. */
export function NewWorkflowButton({ projectId, workflows, onNew }: {
    projectId: string;
    workflows: readonly Workflow[];
    onNew: (definition: WorkflowDefinition) => void;
}) {
    const [busy, setBusy] = useState(false);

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
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
