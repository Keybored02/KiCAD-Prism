import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { LoadError } from "@/components/ui/load-error";
import { OptionSelect } from "@/components/ui/option-select";
import { fetchJson } from "@/lib/api";
import { useServerState } from "@/lib/server-state";
import type { Project } from "@/types/project";

import { copyWorkflow } from "./api";
import type { Workflow } from "./types";

const nameOf = (project: Project) => project.display_name || project.name;

/** A copy of a workflow, with its files, in another project. */
export function CopyDialog({ projectId, workflow, onClose }: { projectId: string; workflow: Workflow; onClose: () => void }) {
    const { name } = workflow.definition;
    const [target, setTarget] = useState("");
    const [copying, setCopying] = useState(false);
    const read = useServerState(["projects", "to-copy-to"], (signal) => fetchJson<Project[]>("/api/projects/", { signal }, "Could not load the projects"));
    const projects = (read.data ?? []).filter(({ id }) => id !== projectId).sort((one, other) => nameOf(one).localeCompare(nameOf(other)));

    const copy = async () => {
        setCopying(true);
        try {
            const { definition } = await copyWorkflow(projectId, workflow, target);
            const project = projects.find(({ id }) => id === target);
            toast.success(`${definition.name} copied to ${project ? nameOf(project) : "the project"}`);
            onClose();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not copy the workflow");
            setCopying(false);
        }
    };

    return (
        <Dialog open onOpenChange={(open) => { if (!open && !copying) onClose(); }}>
            <DialogContent className="sm:max-w-md">
                <form className="grid gap-5" onSubmit={(event) => { event.preventDefault(); void copy(); }}>
                    <DialogHeader>
                        <DialogTitle>Copy {name}</DialogTitle>
                        <DialogDescription className="sr-only">Choose the project to copy it to</DialogDescription>
                    </DialogHeader>
                    {read.error && <LoadError error={read.error.message} onRetry={() => void read.refresh()} />}
                    <div className="grid gap-2">
                        <Label htmlFor="workflow-copy-to">To project</Label>
                        <OptionSelect
                            id="workflow-copy-to"
                            className="w-full"
                            value={target}
                            placeholder={read.data && projects.length === 0 ? "No other project" : "Choose a project"}
                            options={projects.map((project) => ({ value: project.id, label: nameOf(project) }))}
                            onChange={setTarget}
                        />
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" disabled={copying} onClick={onClose}>Cancel</Button>
                        <Button type="submit" disabled={copying || !target}>Copy</Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
