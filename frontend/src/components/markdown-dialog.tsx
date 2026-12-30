import { Suspense, lazy, type ReactNode } from "react";
import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { fetchApi, readApiError } from "@/lib/api";
import { startBrowserDownload } from "@/lib/browser-download";
import { useServerState } from "@/lib/server-state";
import { documentationLinkPath } from "./documentation-links";
import { opensInDialog } from "./history-file-open";

const MarkdownContent = lazy(() =>
    import("./markdown-content").then((module) => ({ default: module.MarkdownContent }))
);

interface MarkdownDialogProps {
    /** The document, as `fileUrl` takes it. */
    path: string;
    /** The address of the document, and of the images and files it names. */
    fileUrl: (path: string) => string;
    /** Another renderer for the text, where a document may show less. */
    render?: (content: string) => ReactNode;
    /** Opens a file the document links to, which `opensInDialog` names. */
    onOpen: (path: string) => void;
    onClose: () => void;
}

/** Shows a Markdown file with its formatting, over the page it was opened from. */
export function MarkdownDialog({ path, fileUrl, render, onOpen, onClose }: MarkdownDialogProps) {
    const url = fileUrl(path);
    const name = path.slice(path.lastIndexOf("/") + 1);
    const { data: content, error } = useServerState(["markdown", url], async (signal) => {
        const response = await fetchApi(url, { signal });
        if (!response.ok) throw new Error(await readApiError(response, "Failed to open the document"));
        return response.text();
    }, { retainMs: 0 });

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent size="reading" aria-describedby={undefined}>
                <DialogHeader className="flex-row items-center justify-between gap-4 space-y-0 pr-8 text-left">
                    <DialogTitle className="min-w-0 truncate">{name}</DialogTitle>
                    <Button size="sm" variant="outline" onClick={() => startBrowserDownload(url, name)}>
                        <Download />
                        Download
                    </Button>
                </DialogHeader>
                {/* Wider on a large screen, but not so wide that a line is hard to follow. */}
                <div key={path} className="themed-scrollbar min-h-0 max-w-[max(56rem,36vw)] overflow-y-auto">
                    {error && <LoadError error={error.message} />}
                    {content === undefined && !error && <LoadingState label="Loading document" />}
                    {content !== undefined && render?.(content)}
                    {content !== undefined && !render && (
                        <Suspense fallback={<LoadingState label="Loading document" />}>
                            <MarkdownContent
                                content={content}
                                resolveImageSrc={(src) => {
                                    const image = documentationLinkPath(path, src);
                                    return image ? fileUrl(image) : src;
                                }}
                                resolveLink={(href) => {
                                    const file = documentationLinkPath(path, href);
                                    if (!file) return undefined;
                                    return { url: fileUrl(file), onOpen: opensInDialog(file) ? () => onOpen(file) : undefined };
                                }}
                            />
                        </Suspense>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    );
}
