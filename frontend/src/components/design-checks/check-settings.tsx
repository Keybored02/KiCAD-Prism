import { useState } from "react";
import { toast } from "sonner";

import { Label } from "@/components/ui/label";
import { PermissionHint } from "@/components/ui/permission-hint";
import { Switch } from "@/components/ui/switch";
import { TooltipProvider } from "@/components/ui/tooltip";
import { fetchJson } from "@/lib/api";

import { ProjectRules } from "./project-rules";

export interface CheckSettingsProps {
    projectId: string;
    /** The revision whose rules to show. */
    commit: string | null;
    enabled: boolean;
    isAdmin: boolean;
    onEnabledChange: (enabled: boolean) => void;
}

/** The ERC and DRC block of Project Settings: the switch of the project, and the rules of its files. */
export function CheckSettings({ projectId, commit, enabled, isAdmin, onEnabledChange }: CheckSettingsProps) {
    const [saving, setSaving] = useState(false);
    const save = async (next: boolean) => {
        setSaving(true);
        try {
            await fetchJson(
                `/api/projects/${projectId}/design/checks/settings`,
                { method: "PUT", body: JSON.stringify({ enabled: next }) },
                "Could not save the ERC and DRC setting",
            );
            onEnabledChange(next);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not save the ERC and DRC setting");
        } finally {
            setSaving(false);
        }
    };
    return (
        <section className="space-y-2" aria-label="ERC and DRC">
            <div className="flex items-center justify-between gap-3">
                <Label htmlFor="designChecks" className="text-sm font-medium">ERC and DRC</Label>
                <TooltipProvider>
                    <PermissionHint blocked={!isAdmin} action="turn ERC and DRC on or off" allowedRoles={["admin"]}>
                        <Switch id="designChecks" checked={enabled} disabled={!isAdmin || saving} onCheckedChange={save} />
                    </PermissionHint>
                </TooltipProvider>
            </div>
            <p className="text-xs text-muted-foreground">
                When off, they are hidden in this project and cannot be run. Release Studio still runs its own.
            </p>
            <ProjectRules projectId={projectId} commit={commit} />
        </section>
    );
}
