import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, File, FileText, Folder, ChevronRight, ChevronDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format-date";
import { FileHistoryButton } from "./file-history";
import { Skeleton } from "@/components/ui/skeleton";
import { FileItem, TreeNode, formatBytes, buildFileTree } from "@/lib/file-utils";
import { fetchJson } from "@/lib/api";
import { startBrowserDownload } from "@/lib/browser-download";
import { documentationFileUrl, documentationImageUrl, documentationLinkPath } from "./documentation-links";
import { FileName } from "./file-name";
import { FileDialog } from "./file-dialog";
import { isImage, isMarkdown, isPdf, isWebPage, opensInDialog } from "./history-file-open";

const MarkdownContent = lazy(() =>
    import("@/components/markdown-content").then((module) => ({ default: module.MarkdownContent }))
);

interface DocumentationBrowserProps {
    projectId: string;
    commit?: string | null;
}

const opensHere = (name: string) => isPdf(name) || isImage(name);
const opensFromName = ({ name }: { name: string }) => opensInDialog(name) || opensHere(name) || isWebPage(name);

function PdfFrame({ title, src }: { title: string; src: string }) {
    // react-doctor-disable-next-line react-doctor/iframe-missing-sandbox - unsandboxed by design: Chromium never loads its PDF viewer in a sandboxed frame, and only a PDF gets here
    return <iframe title={title} src={src} className="h-[75vh] w-full rounded-md border" />;
}

function TreeNodeComponent({
    node,
    projectId,
    onView,
    onDownload,
    level = 0
}: {
    node: TreeNode;
    projectId: string;
    onView: (path: string, name: string) => void;
    onDownload: (path: string) => void;
    level?: number;
}) {
    const [expanded, setExpanded] = useState(false);
    const hasChildren = node.children.length > 0;
    const canOpen = !node.isDir && opensFromName(node);

    return (
        <div>
            <div
                className={`relative flex items-center gap-2 p-2 rounded-md transition-colors ${canOpen ? "hover:bg-muted/60" : ""}`}
                style={{ paddingLeft: `${level * 1.5 + 0.5}rem` }}
            >
                {node.isDir && hasChildren && (
                    <button
                        onClick={() => setExpanded(!expanded)}
                        className="p-0 hover:bg-transparent"
                        aria-label={`${expanded ? 'Collapse' : 'Expand'} ${node.name}`}
                    >
                        {expanded ? (
                            <ChevronDown className="h-4 w-4 text-muted-foreground" />
                        ) : (
                            <ChevronRight className="h-4 w-4 text-muted-foreground" />
                        )}
                    </button>
                )}
                {node.isDir && !hasChildren && <div className="w-4" />}

                {node.isDir ? (
                    <Folder className="h-4 w-4 text-warning flex-shrink-0" />
                ) : isMarkdown(node.name) ? (
                    <FileText className="h-4 w-4 text-primary flex-shrink-0" />
                ) : (
                    <File className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                )}

                <div className="flex-1 min-w-0 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                        <FileName name={node.name} onOpen={canOpen ? () => onView(node.path, node.name) : undefined} />
                        {!node.isDir && (
                            <p className="text-xs text-muted-foreground">
                                {formatBytes(node.size)}
                                {node.lastChange && ` · ${node.lastChange.author}, ${formatDate(node.lastChange.date)}`}
                            </p>
                        )}
                    </div>

                    {!node.isDir && (
                        <div className="relative flex gap-1 flex-shrink-0">
                            <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => onDownload(node.path)}
                                title="Download"
                            >
                                <Download className="h-4 w-4" />
                            </Button>
                            {node.lastChange && <FileHistoryButton path={node.lastChange.path} />}
                        </div>
                    )}
                </div>
            </div>

            {node.isDir && expanded && hasChildren && (
                <div>
                    {node.children.map((child) => (
                        <TreeNodeComponent
                            key={child.path}
                            node={child}
                            projectId={projectId}
                            onView={onView}
                            onDownload={onDownload}
                            level={level + 1}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}

export function DocumentationBrowser({ projectId, commit }: DocumentationBrowserProps) {
    const [files, setFiles] = useState<FileItem[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [viewingDoc, setViewingDoc] = useState<{ path: string; name: string; content?: string } | null>(null);
    const [openError, setOpenError] = useState<{ path: string; name: string; message: string } | null>(null);
    // A text file, or a Markdown file that a document links to and the list does not have.
    const [dialogFile, setDialogFile] = useState<string | null>(null);
    // The document being opened: a later click, or another revision, replaces it.
    const opening = useRef<AbortController | null>(null);

    const appendCommit = useCallback((url: string) => {
        if (!commit) return url;
        return `${url}${url.includes("?") ? "&" : "?"}commit=${encodeURIComponent(commit)}`;
    }, [commit]);

    // Fetch carries the AbortController signal and setters are guarded by
    // `signal.aborted`; the rule cannot see those guards from outside.
    // react-doctor-disable-next-line react-doctor/no-set-state-after-await-in-effect
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;

        const fetchFiles = async () => {
            setLoading(true);
            setFiles([]);
            setError(null);
            setViewingDoc(null);
            setOpenError(null);
            setDialogFile(null);
            try {
                const data = await fetchJson<FileItem[]>(appendCommit(`/api/projects/${projectId}/docs`), { signal });
                if (!signal.aborted) setFiles(data);
            } catch (err) {
                if (err instanceof DOMException && err.name === "AbortError") return;
                if (!signal.aborted) {
                    setError(err instanceof Error && err.message ? err.message : "Failed to load documentation");
                }
            } finally {
                // The abort guard is required: an unconditional reset would let
                // the stale, aborted effect clear the replacement effect's spinner.
                // react-doctor-disable-next-line react-doctor/no-loading-flag-reset-outside-finally
                if (!signal.aborted) setLoading(false);
            }
        };

        void fetchFiles();
        return () => {
            controller.abort();
            opening.current?.abort();
        };
    }, [projectId, appendCommit]);

    const handleView = async (path: string, name: string) => {
        opening.current?.abort();
        const controller = new AbortController();
        opening.current = controller;
        const { signal } = controller;
        setOpenError(null);
        if (isWebPage(name)) {
            window.open(documentationFileUrl(projectId, path, commit), '_blank', 'noopener,noreferrer');
            return;
        }
        if (opensHere(name)) {
            setViewingDoc({ path, name });
            return;
        }
        if (!isMarkdown(name)) {
            setDialogFile(path);
            return;
        }
        try {
            const url = appendCommit(`/api/projects/${projectId}/docs/content?path=${encodeURIComponent(path)}`);
            const data = await fetchJson<{ content: string }>(url, { signal });
            if (!signal.aborted) setViewingDoc({ path, name, content: data.content });
        } catch (err) {
            if (signal.aborted) return;
            setViewingDoc(null);
            setOpenError({ path, name, message: err instanceof Error && err.message ? err.message : "Failed to open the document" });
        }
    };

    const handleDownload = (path: string) => {
        startBrowserDownload(documentationFileUrl(projectId, path, commit), path.slice(path.lastIndexOf("/") + 1));
    };

    const tree = useMemo(() => buildFileTree(files), [files]);

    if (loading) {
        return <Skeleton className="h-64 w-full" />;
    }

    const dialog = dialogFile && (
        <FileDialog
            path={dialogFile}
            fileUrl={(path) => documentationFileUrl(projectId, path, commit)}
            onClose={() => setDialogFile(null)}
        />
    );

    if (viewingDoc) {
        const url = documentationFileUrl(projectId, viewingDoc.path, commit);
        return (
            <div className="space-y-4">
                <div className="sticky top-0 z-10 bg-background/95 backdrop-blur border-b pb-4 -mx-6 px-6 -mt-6 pt-6 flex items-center justify-between">
                    <h3 className="text-lg font-semibold">{viewingDoc.name}</h3>
                    <Button variant="outline" size="sm" onClick={() => setViewingDoc(null)}>
                        <X className="h-4 w-4 mr-2" />
                        Close
                    </Button>
                </div>
                {viewingDoc.content === undefined && isPdf(viewingDoc.name) && (
                    <PdfFrame title={viewingDoc.name} src={url} />
                )}
                {viewingDoc.content === undefined && isImage(viewingDoc.name) && (
                    <img
                        alt={viewingDoc.name}
                        src={url}
                        className="max-h-[75vh] w-full rounded-md border bg-preview-surface object-contain"
                    />
                )}
                {viewingDoc.content !== undefined && (
                    <Suspense fallback={<div className="text-sm text-muted-foreground">Loading document...</div>}>
                        <MarkdownContent
                            content={viewingDoc.content}
                            resolveImageSrc={(src) => documentationImageUrl(projectId, viewingDoc.path, src, commit)}
                            resolveLink={(href) => {
                                const path = documentationLinkPath(viewingDoc.path, href);
                                if (!path) return undefined;
                                const file = files.find((item) => item.path === path && opensFromName(item));
                                let onOpen = opensInDialog(path) ? () => setDialogFile(path) : undefined;
                                if (file) onOpen = () => void handleView(path, file.name);
                                return { url: documentationFileUrl(projectId, path, commit), onOpen };
                            }}
                        />
                    </Suspense>
                )}
                {dialog}
            </div>
        );
    }

    if (error) {
        return (
            <div
                role="alert"
                className="border border-destructive/40 bg-destructive/10 rounded-lg p-6 text-center text-sm text-destructive"
            >
                {error}
            </div>
        );
    }

    if (files.length === 0) {
        return <p className="text-sm text-muted-foreground text-center py-8">No documentation found</p>;
    }

    return (
        <div className="space-y-3">
            {openError && (
                <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 border border-destructive/40 bg-destructive/10 rounded-lg px-4 py-2 text-sm text-destructive"
                >
                    <span className="min-w-0 break-words">Could not open {openError.name}: {openError.message}</span>
                    <Button variant="outline" size="sm" onClick={() => void handleView(openError.path, openError.name)}>
                        Retry
                    </Button>
                </div>
            )}
            <div className="border rounded-lg p-4 max-h-[600px] overflow-y-auto">
                <div className="space-y-1">
                    {tree.map((node) => (
                        <TreeNodeComponent
                            key={node.path}
                            node={node}
                            projectId={projectId}
                            onView={handleView}
                            onDownload={handleDownload}
                        />
                    ))}
                </div>
            </div>
            {dialog}
        </div>
    );
}
