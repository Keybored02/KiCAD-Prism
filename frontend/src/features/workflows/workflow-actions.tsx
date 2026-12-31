import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { downloadFile } from "@/components/release-studio/api";

import * as api from "./api";
import { CopyDialog } from "./copy-dialog";
import { freeName } from "./names";
import { OptionsDialog } from "./options-dialog";
import type { Workflow } from "./types";
import { WorkflowMenu, type WorkflowAction } from "./workflow-menu";

type Asked = "options" | "copy" | "unshare" | "reset" | "remove";

/** A card's menu, with the dialogs and requests behind it. */
export function WorkflowActions({ projectId, workflow, workflows, canChoose, canCreate, isAdmin, onOpen, onLastRun, onChanged }: {
    projectId: string;
    workflow: Workflow;
    workflows: readonly Workflow[];
    canChoose: boolean;
    canCreate: boolean;
    isAdmin: boolean;
    /** Show its steps in the editor. */
    onOpen: () => void;
    onLastRun?: () => void;
    onChanged: () => Promise<void>;
}) {
    const [asked, setAsked] = useState<Asked | null>(null);
    const [busy, setBusy] = useState(false);
    const { definition, settings } = workflow;

    const change = async (action: () => Promise<unknown>) => {
        setBusy(true);
        try {
            await action();
            setAsked(null);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Request failed");
        } finally {
            setBusy(false);
            // Also after a refusal: the workflow may have changed meanwhile.
            await onChanged();
        }
    };
    const hide = (hidden: boolean) => change(() => api.saveSettings(projectId, workflow, { ...settings, hidden }));
    const run: Record<WorkflowAction, () => void> = {
        edit: onOpen,
        view: onOpen,
        "last-run": () => onLastRun?.(),
        options: () => setAsked("options"),
        duplicate: () => void change(() => api.createWorkflow(projectId, { ...definition, name: freeName(definition.name, workflows) })),
        copy: () => setAsked("copy"),
        export: () => {
            void downloadFile(api.exportUrl(projectId, workflow), `${definition.name}.prism-workflow.json`)
                .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Download failed"));
        },
        share: () => void change(() => api.shareWorkflow(projectId, workflow, true)),
        unshare: () => setAsked("unshare"),
        hide: () => void hide(true),
        show: () => void hide(false),
        reset: () => setAsked("reset"),
        remove: () => setAsked("remove"),
    };
    const confirms = {
        unshare: {
            title: `Stop sharing ${definition.name}?`,
            description: `Other projects can't run it anymore.${usedBy(workflow)}`,
            confirmLabel: "Stop sharing",
            action: () => api.shareWorkflow(projectId, workflow, false),
        },
        reset: {
            title: `Reset ${definition.name}?`,
            description: "This project's changes to it are replaced by Prism's version.",
            confirmLabel: "Reset",
            action: () => api.resetWorkflow(projectId, workflow),
        },
        remove: {
            title: `Remove ${definition.name}?`,
            description: workflow.shared
                ? `It is removed from every project.${usedBy(workflow)}`
                : "The files it committed stay in the repository.",
            confirmLabel: "Remove",
            action: () => api.removeWorkflow(projectId, workflow),
        },
    };
    const { origin, shared, customized, can_edit: canEdit } = workflow;
    const prisms = origin === "prism";
    const canHide = canChoose && (origin !== "project" || shared);
    const allowed: Record<WorkflowAction, boolean> = {
        edit: canEdit,
        view: !canEdit,
        "last-run": onLastRun !== undefined,
        options: canChoose,
        duplicate: canCreate,
        copy: canCreate,
        export: true,
        share: isAdmin && !prisms && !shared,
        unshare: isAdmin && !prisms && shared,
        hide: canHide && !settings.hidden,
        show: canHide && settings.hidden,
        reset: canEdit && prisms && customized,
        remove: canEdit && !prisms,
    };
    const confirm = asked && asked !== "options" && asked !== "copy" ? confirms[asked] : null;

    return (
        <>
            <WorkflowMenu
                name={definition.name}
                allowed={allowed}
                onAction={(action) => run[action]()}
            />
            {asked === "options" && (
                <OptionsDialog projectId={projectId} workflow={workflow} onSaved={onChanged} onClose={() => setAsked(null)} />
            )}
            {asked === "copy" && <CopyDialog projectId={projectId} workflow={workflow} onClose={() => setAsked(null)} />}
            {confirm && (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => { if (!open) setAsked(null); }}
                    title={confirm.title}
                    description={confirm.description}
                    confirmLabel={confirm.confirmLabel}
                    busy={busy}
                    onConfirm={() => void change(confirm.action)}
                />
            )}
        </>
    );
}

function usedBy({ projects_using: count }: Workflow): string {
    return count > 0 ? ` ${count} ${count === 1 ? "project has" : "projects have"} their own options for it.` : "";
}
