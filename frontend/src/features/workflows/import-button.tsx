import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

import { filesMissing, importWorkflow } from "./api";

/** Adds a workflow from a file that Export wrote, here or on another Prism. */
export function ImportButton({ projectId, onImported }: { projectId: string; onImported: () => Promise<void> }) {
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [asked, setAsked] = useState<{ file: File; missing: string[] } | null>(null);

    const add = async (file: File, withoutFiles = false) => {
        setBusy(true);
        try {
            const { definition } = await importWorkflow(projectId, file, withoutFiles);
            setAsked(null);
            toast.success(`${definition.name} imported`);
            await onImported();
        } catch (error) {
            const missing = filesMissing(error);
            if (missing) setAsked({ file, missing });
            else toast.error(error instanceof Error ? error.message : "Could not import the workflow");
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <input
                ref={input}
                type="file"
                accept=".json,.zip,application/json,application/zip"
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
            <ConfirmDialog
                open={asked !== null}
                onOpenChange={(open) => { if (!open) setAsked(null); }}
                title={asked?.missing.length === 1 ? "A file is missing" : "Some files are missing"}
                description={`${asked?.file.name ?? ""} doesn't have ${asked?.missing.join(", ") ?? ""}. You can upload them later in the workflow's Files.`}
                confirmLabel="Import anyway"
                destructive={false}
                busy={busy}
                onConfirm={() => { if (asked) void add(asked.file, true); }}
            />
        </>
    );
}
