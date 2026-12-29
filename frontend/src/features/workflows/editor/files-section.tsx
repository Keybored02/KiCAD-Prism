import { useRef, useState } from "react";
import { Download, Upload, X } from "lucide-react";
import { toast } from "sonner";

import { downloadFile } from "@/components/release-studio/api";
import { Button } from "@/components/ui/button";

import { fileUrl, uploadFile } from "../api";
import type { Workflow, WorkflowFile } from "../types";
import { Section } from "./section";

/** Files that come with the workflow, such as a preset or a script. A command finds them in `{files}`. */
export function FilesSection({ projectId, workflow, files, readOnly, onAdd, onRemove }: {
    projectId: string;
    /** The saved workflow. Only its files can be downloaded. */
    workflow: Workflow | null;
    files: readonly WorkflowFile[];
    readOnly: boolean;
    onAdd: (file: WorkflowFile) => void;
    onRemove: (name: string) => void;
}) {
    const input = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);

    const upload = async (file: File) => {
        try {
            const { name, sha256 } = await uploadFile(projectId, file);
            onAdd({ name, sha256 });
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Upload failed");
        }
    };
    const uploadAll = async (chosen: File[]) => {
        setBusy(true);
        try {
            await Promise.all(chosen.map(upload));
        } finally {
            setBusy(false);
        }
    };
    const download = (saved: Workflow, file: WorkflowFile) => {
        void downloadFile(fileUrl(projectId, saved, file), file.name)
            .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Download failed"));
    };

    return (
        <Section
            title="Files"
            action={!readOnly && (
                <Button type="button" size="sm" variant="ghost" aria-label="Upload files" disabled={busy} onClick={() => input.current?.click()}>
                    <Upload />
                    Upload
                </Button>
            )}
        >
            <input
                ref={input}
                type="file"
                multiple
                className="sr-only"
                tabIndex={-1}
                aria-label="Files for the workflow"
                onChange={(event) => {
                    const chosen = [...(event.target.files ?? [])];
                    event.target.value = ""; // The same file can be chosen again.
                    void uploadAll(chosen);
                }}
            />
            {files.length > 0 && (
                <ul className="grid gap-px">
                    {files.map((file) => {
                        const saved = workflow?.definition.files.some(({ sha256 }) => sha256 === file.sha256) ? workflow : null;
                        return (
                            <li key={file.name} className="flex min-h-8 items-center gap-1 text-sm">
                                <span className="min-w-0 flex-1 truncate" title={file.name}>{file.name}</span>
                                {saved && (
                                    <Button type="button" size="icon-sm" variant="ghost" title="Download" aria-label={`Download ${file.name}`} onClick={() => download(saved, file)}>
                                        <Download />
                                    </Button>
                                )}
                                {!readOnly && (
                                    <Button type="button" size="icon-sm" variant="ghost" title="Remove" aria-label={`Remove ${file.name}`} onClick={() => onRemove(file.name)}>
                                        <X />
                                    </Button>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
        </Section>
    );
}
