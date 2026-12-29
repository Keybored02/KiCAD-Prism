import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { OptionSelect } from "@/components/ui/option-select";

import { saveSettings } from "./api";
import { canBeInReleases } from "./in-release";
import { changedValues, CheckField, OptionFields, optionValues } from "./option-fields";
import type { Workflow } from "./types";

const AFTER_RUN = [
    { value: "commit", label: "Commit to the project" },
    { value: "download", label: "Keep for download" },
];

/** What this project starts a workflow with. The workflow itself doesn't change. */
export function OptionsDialog({ projectId, workflow, onSaved, onClose }: {
    projectId: string;
    workflow: Workflow;
    onSaved: () => Promise<void>;
    onClose: () => void;
}) {
    const { definition, settings } = workflow;
    const [options, setOptions] = useState(() => optionValues(definition, settings.options));
    const [afterRun, setAfterRun] = useState<string>(settings.after_run);
    const [inReleases, setInReleases] = useState(settings.include_in_releases);
    const [saving, setSaving] = useState(false);

    const save = async () => {
        setSaving(true);
        try {
            await saveSettings(projectId, workflow, {
                ...settings,
                options: changedValues(definition, options),
                after_run: afterRun === "download" ? "download" : "commit",
                include_in_releases: inReleases,
            });
            await onSaved();
            onClose();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not save the options");
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
            <DialogContent className="sm:max-w-md">
                <form className="grid gap-5" onSubmit={(event) => { event.preventDefault(); void save(); }}>
                    <DialogHeader>
                        <DialogTitle>{definition.name}</DialogTitle>
                        <DialogDescription className="sr-only">What this project starts the workflow with</DialogDescription>
                    </DialogHeader>
                    <OptionFields definition={definition} values={options} onChange={setOptions} />
                    <div className="grid gap-2">
                        <Label htmlFor="workflow-after-run">After a run</Label>
                        <OptionSelect id="workflow-after-run" className="w-full" value={afterRun} options={AFTER_RUN} onChange={setAfterRun} />
                    </div>
                    {canBeInReleases(workflow) && (
                        <CheckField label="Include in new releases" checked={inReleases} onChange={setInReleases} />
                    )}
                    <DialogFooter>
                        <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
                        <Button type="submit" disabled={saving}>Save</Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
