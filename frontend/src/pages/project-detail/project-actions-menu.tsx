import { Suspense, lazy, useState } from "react";
import { ExternalLink, FolderGit2, Link2, MoreHorizontal, Settings, Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useRepositoryFolder } from "@/lib/repository-folder";

import type { CheckSettingsProps } from "@/components/design-checks/check-settings";

const PathConfigDialog = lazy(() =>
    import("@/components/path-config-dialog").then((module) => ({ default: module.PathConfigDialog }))
);
const DownloadProjectDialog = lazy(() =>
    import("./download-project-dialog").then((module) => ({ default: module.DownloadProjectDialog }))
);
const TrackerSettingsDialog = lazy(() =>
    import("@/features/tracker-integration/tracker-settings-dialog")
        .then((module) => ({ default: module.TrackerSettingsDialog }))
);

/**
 * The header's less frequent project actions behind one button: open in
 * KiCad or on the Git server, download, the issue tracker and project settings,
 * with the dialogs they open. `revision` is the commit or branch the page shows.
 */
export function ProjectActionsMenu({ projectId, revision, commit, canDownload, canManage, checks }: {
    projectId: string;
    revision: string | null;
    /** The commit the page shows. */
    commit: string | null;
    canDownload: boolean;
    canManage: boolean;
    /** ERC and DRC of the project, for its settings. */
    checks: CheckSettingsProps;
}) {
    const [dialog, setDialog] = useState<"download" | "settings" | "tracker" | null>(null);
    const repository = useRepositoryFolder(projectId, revision);
    const close = (open: boolean) => { if (!open) setDialog(null); };

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="Project actions" title="Project actions">
                        <MoreHorizontal className="h-4 w-4" />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                    {/* A prism:// link the local Prism agent handles: it finds the
                        project by its marker, clones it if this machine lacks it,
                        and opens it. Without the agent the browser ignores the
                        scheme, which a page cannot detect. */}
                    <DropdownMenuItem onSelect={() => { window.location.href = `prism://open/${projectId}`; }}>
                        <ExternalLink />
                        Open in KiCad
                    </DropdownMenuItem>
                    {repository?.url ? (
                        <DropdownMenuItem asChild>
                            <a href={repository.url} target="_blank" rel="noreferrer">
                                <FolderGit2 />
                                {repository.server ? `Open on ${repository.server}` : "Open Repository"}
                            </a>
                        </DropdownMenuItem>
                    ) : null}
                    {canDownload ? (
                        <DropdownMenuItem onSelect={() => setDialog("download")}>
                            <Download />
                            Download Project
                        </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem onSelect={() => setDialog("tracker")}>
                        <Link2 />
                        Issue Tracker
                    </DropdownMenuItem>
                    {canManage ? (
                        <DropdownMenuItem onSelect={() => setDialog("settings")}>
                            <Settings />
                            Project Settings
                        </DropdownMenuItem>
                    ) : null}
                </DropdownMenuContent>
            </DropdownMenu>

            {dialog === "download" ? (
                <Suspense fallback={null}>
                    <DownloadProjectDialog projectId={projectId} commit={commit} open onOpenChange={close} />
                </Suspense>
            ) : null}
            {dialog === "settings" ? (
                <Suspense fallback={null}>
                    <PathConfigDialog projectId={projectId} checks={checks} open onOpenChange={close} />
                </Suspense>
            ) : null}
            {dialog === "tracker" ? (
                <Suspense fallback={null}>
                    <TrackerSettingsDialog projectId={projectId} isAdmin={checks.isAdmin} open onOpenChange={close} />
                </Suspense>
            ) : null}
        </>
    );
}
