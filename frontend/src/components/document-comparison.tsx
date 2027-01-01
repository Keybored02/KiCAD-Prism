import { useEffect, useState } from "react";

import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LoadingState } from "@/components/ui/loading-state";
import { useFileText } from "@/hooks/use-file-text";
import { fetchApi, readApiError } from "@/lib/api";
import { useServerState } from "@/lib/server-state";
import { isImage, isPdf } from "./history-file-open";
import { TextComparison } from "./text-comparison";

/** One of the two versions. */
export interface DocumentVersion {
    /** The release, or the message of the commit. */
    label: string;
    url: string;
}

interface Versions {
    base: DocumentVersion;
    compare: DocumentVersion;
}

function Failure({ version, error }: { version: DocumentVersion; error: Error | null }) {
    return error && <p role="alert" className="text-sm text-destructive">{`${version.label}: ${error.message}`}</p>;
}

function TextVersions({ base, compare }: Versions) {
    const before = useFileText(base.url);
    const after = useFileText(compare.url);
    if (before.error || after.error) {
        return (
            <>
                <Failure version={base} error={before.error} />
                <Failure version={compare} error={after.error} />
            </>
        );
    }
    if (before.data === undefined || after.data === undefined) return <LoadingState label="Loading versions" />;
    return <TextComparison before={before.data} after={after.data} />;
}

/** The file as an address of this page, so a failed read is a message and not the server's answer in a frame. */
function useFileObject(url: string, type?: string) {
    const { data, error } = useServerState<Blob>(["file-object", url], async (signal) => {
        const response = await fetchApi(url, { signal });
        if (!response.ok) throw new Error(await readApiError(response, "Failed to open the file"));
        return response.blob();
    }, { retainMs: 0 });
    const [address, setAddress] = useState<string>();
    useEffect(() => {
        if (!data) return undefined;
        const created = URL.createObjectURL(type ? new Blob([data], { type }) : data);
        setAddress(created);
        return () => URL.revokeObjectURL(created);
    }, [data, type]);
    return { address, error };
}

function Pane({ slot, name, version }: { slot: string; name: string; version: DocumentVersion }) {
    const pdf = isPdf(name);
    const { address, error } = useFileObject(version.url, pdf ? "application/pdf" : undefined);
    const title = `${slot}: ${version.label}`;
    return (
        <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-2" aria-label={title}>
            <p className="truncate text-xs" title={version.label}>
                <span className="text-muted-foreground">{slot}: </span>
                <span className="font-medium">{version.label}</span>
            </p>
            <Failure version={version} error={error} />
            {!address && !error && <LoadingState label="Loading version" />}
            {address && pdf && (
                // react-doctor-disable-next-line react-doctor/iframe-missing-sandbox - Chromium never loads its PDF viewer in a sandboxed frame, and the type of this object is always PDF
                <iframe title={title} src={`${address}#view=FitH`} className="min-h-0 w-full flex-1 rounded-md border bg-preview-surface" />
            )}
            {address && !pdf && (
                <div className="flex min-h-0 flex-1 rounded-md border bg-preview-surface p-2">
                    <img alt={title} src={address} className="m-auto max-h-full max-w-full object-contain" />
                </div>
            )}
        </section>
    );
}

/** Two versions of a document: text line by line, PDFs and images side by side. */
export function DocumentComparison({ name, base, compare, onClose }: Versions & { name: string; onClose: () => void }) {
    const sideBySide = isPdf(name) || isImage(name);
    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            {/* Fills the screen, placed by its edges. */}
            <DialogContent
                className="inset-2 flex w-auto max-w-none translate-x-0 translate-y-0 flex-col !animate-none sm:inset-6 2xl:inset-10"
                aria-describedby={undefined}
            >
                <DialogHeader className="pr-8 text-left">
                    <DialogTitle className="truncate">{name}</DialogTitle>
                    {!sideBySide && (
                        <p className="text-xs [overflow-wrap:anywhere]">
                            <span className="text-muted-foreground">Base: </span>
                            <span className="font-medium">{base.label}</span>
                            <span className="mx-2 text-muted-foreground">→</span>
                            <span className="text-muted-foreground">Compare: </span>
                            <span className="font-medium">{compare.label}</span>
                        </p>
                    )}
                </DialogHeader>
                {sideBySide ? (
                    <div className="flex min-h-0 flex-1 flex-col gap-4 md:flex-row">
                        <Pane slot="Base" name={name} version={base} />
                        <Pane slot="Compare" name={name} version={compare} />
                    </div>
                ) : <TextVersions base={base} compare={compare} />}
            </DialogContent>
        </Dialog>
    );
}
