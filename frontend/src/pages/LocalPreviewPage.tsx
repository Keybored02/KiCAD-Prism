import { useNavigate } from "react-router-dom";
import { ArrowLeft, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { LocalDesigns } from "@/features/local-preview/local-designs";
import { LocalFilePicker } from "@/features/local-preview/local-file-picker";
import { useLocalPreview } from "@/features/local-preview/local-preview-context";
import { useLocalDrop } from "@/features/local-preview/use-local-drop";
import { canOpenSupply, canWriteCatalog } from "@/lib/roles";
import type { User } from "@/types/auth";

/** Shows a KiCad project from this computer. The server receives only what the user checks or proposes. */
export function LocalPreviewPage({ user }: { user: User }) {
    const navigate = useNavigate();
    const { preview, close } = useLocalPreview();
    const { dragging, handlers } = useLocalDrop(true);
    const ready = preview.status === "ready";
    return (
        <div className="flex h-app-viewport flex-col bg-background text-foreground" {...handlers}>
            <header className="flex min-h-12 items-center gap-3 border-b px-3 py-1.5 md:px-4">
                <Button variant="ghost" size="icon-sm" title="Back" aria-label="Back" onClick={() => { close(); navigate("/"); }}>
                    <ArrowLeft className="h-4 w-4" />
                </Button>
                <h1 className="min-w-0 truncate text-base font-semibold tracking-tight">{ready ? preview.opened.name : "Local preview"}</h1>
                <Badge variant="outline" className="shrink-0">
                    {ready && <span className="hidden sm:inline">Local preview,</span>}
                    {ready ? "not saved" : "Not saved"}
                </Badge>
                <div className="flex-1" />
                {ready && <Button variant="outline" size="sm" onClick={close}><X />Close files</Button>}
            </header>
            <main className="flex min-h-0 flex-1 flex-col">
                {ready ? (
                    <LocalDesigns
                        key={preview.id} openedKey={preview.id} opened={preview.opened}
                        bomUser={canOpenSupply(user.role) ? user : null} canPropose={canWriteCatalog(user.role)}
                    />
                ) : preview.status === "reading" ? (
                    <LoadingState label="Reading files" />
                ) : (
                    <LocalFilePicker dragging={dragging} message={preview.status === "failed" ? preview.message : null} />
                )}
            </main>
        </div>
    );
}
