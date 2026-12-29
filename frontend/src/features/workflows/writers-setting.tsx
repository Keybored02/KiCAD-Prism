import { useId, useState } from "react";
import { toast } from "sonner";

import { Label } from "@/components/ui/label";
import { LoadError } from "@/components/ui/load-error";
import { Switch } from "@/components/ui/switch";
import { fetchJson } from "@/lib/api";
import { useServerState } from "@/lib/server-state";

interface Writers {
    only_admins: boolean;
}

const URL = "/api/settings/workflows";

/** Whether designers may write workflows, or only administrators. Designers run them either way. */
export function WorkflowWritersSetting() {
    const id = useId();
    const { data, error, refresh } = useServerState(
        ["settings", "workflow-writers"], (signal) => fetchJson<Writers>(URL, { signal }, "Could not load who writes workflows"),
    );
    const [saving, setSaving] = useState(false);

    const save = async (onlyAdmins: boolean) => {
        setSaving(true);
        try {
            await fetchJson<Writers>(URL, { method: "PUT", body: JSON.stringify({ only_admins: onlyAdmins }) }, "Could not save the setting");
            await refresh();
        } catch (failure) {
            toast.error(failure instanceof Error ? failure.message : "Could not save the setting");
        } finally {
            setSaving(false);
        }
    };

    if (error && !data) return <LoadError error={error.message} onRetry={() => void refresh()} />;
    return (
        <div className="flex items-center justify-between gap-4 rounded-md border p-4">
            <Label htmlFor={id} className="text-sm">Only administrators write workflows</Label>
            <Switch id={id} checked={data?.only_admins ?? false} disabled={!data || saving} onCheckedChange={(on) => void save(on)} />
        </div>
    );
}
