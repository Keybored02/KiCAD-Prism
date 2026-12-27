import { Suspense, lazy, useState } from "react";
import { ExternalLink, MoreHorizontal, Settings } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const PathConfigDialog = lazy(() =>
    import("@/components/path-config-dialog").then((module) => ({ default: module.PathConfigDialog }))
);

/**
 * The header's less frequent project actions behind one button: open in
 * KiCad and project settings, with the dialog it opens.
 */
export function ProjectActionsMenu({ projectId, canManage }: {
    projectId: string;
    canManage: boolean;
}) {
    const [settingsOpen, setSettingsOpen] = useState(false);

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
                    {canManage ? (
                        <DropdownMenuItem onSelect={() => setSettingsOpen(true)}>
                            <Settings />
                            Project Settings
                        </DropdownMenuItem>
                    ) : null}
                </DropdownMenuContent>
            </DropdownMenu>

            {settingsOpen ? (
                <Suspense fallback={null}>
                    <PathConfigDialog projectId={projectId} open onOpenChange={setSettingsOpen} />
                </Suspense>
            ) : null}
        </>
    );
}
