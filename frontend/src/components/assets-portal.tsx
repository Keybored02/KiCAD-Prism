import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, File, FileText, Package, Image as ImageIcon, Folder, ChevronRight, ChevronDown, CircuitBoard } from "lucide-react";
import { WorkspaceSectionHeading } from "@/components/workspace/workspace-section-heading";
import { AssetsIntro } from "@/components/assets-intro";
import { CommittedIn, OutdatedBadge, useOutputOrigins, type OutputOrigins } from "@/components/output-provenance";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadError } from "@/components/ui/load-error";
import { EmptyState } from "@/components/ui/empty-state";
import { FileItem, TreeNode, formatBytes, buildFileTree, calculateTotalSize } from "@/lib/file-utils";
import { fetchApi, readApiError } from "@/lib/api";
import { startBrowserDownload } from "@/lib/browser-download";
import { FileName } from "@/components/file-name";
import { FileDialog } from "@/components/file-dialog";
import { isImage, isPdf, isWebPage, opensInDialog } from "@/components/history-file-open";
import { BoardFileDialog } from "@/components/board-file-dialog";
import { FabricationDialog } from "@/components/fabrication-viewer/fabrication-dialog";
import { RepositoryModels, outputModelPath, useModelSelection, useRepositoryModels } from "@/components/repository-models/repository-models";
import { holdsLayers, isLayerName, outputsSource, type OutputType } from "@/components/fabrication-viewer/sources";

interface FabricationTarget {
    type: OutputType;
    /** Folder inside the output folder; its direct Gerber and drill files are shown. */
    folder: string;
    /** Open on this file's layer. */
    focusFile?: string;
}

const dirname = (path: string) => path.split("/").slice(0, -1).join("/");

const OUTPUTS_LABEL: Record<OutputType, string> = {
    design: "Design Outputs",
    manufacturing: "Manufacturing Outputs",
};

/** Opens a whole output folder as one package: Gerbers, drills, positions and BOM in their own folders. */
function OutputsViewerButton({ label, onOpen }: { label: string; onOpen: () => void }) {
    return (
        <Button
            size="sm"
            variant="ghost"
            onClick={onOpen}
            className="h-7 flex-shrink-0"
            title="Open in the Gerber viewer"
            aria-label={`Open ${label} in the Gerber viewer`}
        >
            <CircuitBoard className="h-4 w-4" />
        </Button>
    );
}

interface AssetsPortalProps {
    projectId: string;
    commit?: string | null;
}

function getFileIcon(type: string, isDir: boolean) {
    if (isDir) return Folder;

    switch (type.toLowerCase()) {
        case 'pdf':
            return FileText;
        case 'zip':
        case 'rar':
        case '7z':
            return Package;
        case 'png':
        case 'jpg':
        case 'jpeg':
        case 'webp':
            return ImageIcon;
        default:
            return File;
    }
}

function TreeNodeComponent({
    node,
    type,
    projectId,
    onDownload,
    onPreview,
    onViewFabrication,
    onViewBoard,
    modelPreview,
    origins,
    level = 0
}: {
    node: TreeNode;
    type: string;
    projectId: string;
    onDownload: (path: string, type: string) => void;
    onPreview: (path: string, type: string) => void;
    onViewFabrication: (folder: string, focusFile?: string) => void;
    onViewBoard: (path: string) => void;
    /** Opens the STEP preview for a file, or null when it has none. */
    modelPreview: (path: string) => (() => void) | null;
    origins: OutputOrigins | undefined;
    level?: number;
}) {
    const [expanded, setExpanded] = useState(false);
    const Icon = getFileIcon(node.type, node.isDir);
    const hasChildren = node.children.length > 0;
    const opensInBrowser = !node.isDir && (opensInDialog(node.name) || isPdf(node.name) || isImage(node.name) || isWebPage(node.name));
    const openModel = node.isDir ? null : modelPreview(node.path);
    const openLayer = !node.isDir && isLayerName(node.name) ? () => onViewFabrication(dirname(node.path), node.name) : null;
    const openBoard = !node.isDir && node.name.toLowerCase().endsWith(".kicad_pcb") ? () => onViewBoard(node.path) : null;
    const open = openModel ?? openLayer ?? openBoard ?? (opensInBrowser ? () => onPreview(node.path, type) : null);
    const opensAsPackage = node.isDir && holdsLayers(node.children);

    return (
        <div>
            <div
                className={`relative flex items-center gap-2 p-2 rounded-md transition-colors ${open ? "hover:bg-muted/60" : ""}`}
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

                <Icon className={`h-4 w-4 ${node.isDir ? 'text-warning' : 'text-primary'} flex-shrink-0`} />

                <div className="flex-1 min-w-0 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                        <FileName name={node.name} onOpen={open ?? undefined} />
                        {!node.isDir && (
                            <p className="text-xs text-muted-foreground">
                                {formatBytes(node.size)}
                                <CommittedIn origin={origins?.get(node.path)} />
                            </p>
                        )}
                    </div>

                    <div className="ml-auto flex-shrink-0"><OutdatedBadge node={node} origins={origins} /></div>

                    {opensAsPackage && (
                        <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => onViewFabrication(node.path)}
                            className="flex-shrink-0"
                            title="Open Gerbers in the viewer"
                            aria-label={`Open ${node.name} in the Gerber viewer`}
                        >
                            <CircuitBoard className="h-4 w-4" />
                        </Button>
                    )}

                    {!node.isDir && (
                        <div className="relative flex items-center gap-1">
                            <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => onDownload(node.path, type)}
                                className="flex-shrink-0"
                                title="Download"
                            >
                                <Download className="h-4 w-4" />
                            </Button>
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
                            type={type}
                            projectId={projectId}
                            onDownload={onDownload}
                            onPreview={onPreview}
                            onViewFabrication={onViewFabrication}
                            onViewBoard={onViewBoard}
                            modelPreview={modelPreview}
                            origins={origins}
                            level={level + 1}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}

export function AssetsPortal({ projectId, commit }: AssetsPortalProps) {
    const [designFiles, setDesignFiles] = useState<FileItem[]>([]);
    const [mfgFiles, setMfgFiles] = useState<FileItem[]>([]);
    const [designError, setDesignError] = useState<string | null>(null);
    const [mfgError, setMfgError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);
    const retry = () => setAttempt((count) => count + 1);
    const [loading, setLoading] = useState(true);
    const [viewing, setViewing] = useState<FabricationTarget | null>(null);
    const designOrigins = useOutputOrigins(projectId, "design", commit ?? null);
    const mfgOrigins = useOutputOrigins(projectId, "manufacturing", commit ?? null);
    const [board, setBoard] = useState<{ type: OutputType; path: string } | null>(null);
    const models = useRepositoryModels(projectId, commit);
    const selectModel = useModelSelection();
    const modelPreview = useCallback((type: "design" | "manufacturing") => (path: string) => {
        const repoPath = outputModelPath(models.data, type, path);
        return repoPath ? () => selectModel(repoPath) : null;
    }, [models.data, selectModel]);

    const appendCommit = useCallback((url: string) => {
        if (!commit) return url;
        return `${url}${url.includes("?") ? "&" : "?"}commit=${encodeURIComponent(commit)}`;
    }, [commit]);

    // Fetches carry the AbortController signal and every setter is guarded by
    // `signal.aborted`; the rule cannot see those guards from outside.
    // react-doctor-disable-next-line react-doctor/no-set-state-after-await-in-effect
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;

        const fetchPane = async (
            url: string,
            fallbackError: string,
            onSuccess: (items: FileItem[]) => void,
            onError: (message: string) => void,
        ) => {
            try {
                const res = await fetchApi(url, { signal });
                if (signal.aborted) return;
                if (res.ok) {
                    const data = (await res.json()) as FileItem[];
                    if (!signal.aborted) onSuccess(data);
                } else {
                    const message = (await readApiError(res, fallbackError)) || fallbackError;
                    if (!signal.aborted) onError(message);
                }
            } catch (err) {
                if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
                const message = err instanceof Error && err.message ? err.message : fallbackError;
                onError(message);
            }
        };

        const fetchFiles = async () => {
            setLoading(true);
            setDesignFiles([]);
            setMfgFiles([]);
            setDesignError(null);
            setMfgError(null);
            try {
                await Promise.all([
                    fetchPane(
                        appendCommit(`/api/projects/${projectId}/files?type=design`),
                        "Failed to load design outputs",
                        setDesignFiles,
                        setDesignError,
                    ),
                    fetchPane(
                        appendCommit(`/api/projects/${projectId}/files?type=manufacturing`),
                        "Failed to load manufacturing outputs",
                        setMfgFiles,
                        setMfgError,
                    ),
                ]);
            } finally {
                // The abort guard is required: an unconditional reset would let
                // the stale, aborted effect clear the replacement effect's spinner.
                // react-doctor-disable-next-line react-doctor/no-loading-flag-reset-outside-finally
                if (!signal.aborted) setLoading(false);
            }
        };

        void fetchFiles();
        return () => controller.abort();
    }, [projectId, appendCommit, attempt]);

    // The Markdown file being read.
    const [reading, setReading] = useState<{ path: string; type: string } | null>(null);

    const downloadUrl = (path: string, type: string) =>
        appendCommit(`/api/projects/${projectId}/download?path=${encodeURIComponent(path)}&type=${type}`);
    const handleDownload = (path: string, type: string) => {
        startBrowserDownload(downloadUrl(path, type), path.slice(path.lastIndexOf("/") + 1));
    };

    const previewUrl = (path: string, type: string) =>
        appendCommit(`/api/projects/${projectId}/download?path=${encodeURIComponent(path)}&type=${type}&inline=true`);

    const handlePreview = (path: string, type: string) => {
        if (opensInDialog(path)) {
            setReading({ path, type });
            return;
        }
        window.open(previewUrl(path, type), '_blank', 'noopener,noreferrer');
    };

    const designTree = useMemo(() => buildFileTree(designFiles), [designFiles]);
    const mfgTree = useMemo(() => buildFileTree(mfgFiles), [mfgFiles]);
    const designHasLayers = useMemo(() => holdsLayers(designTree), [designTree]);
    const mfgHasLayers = useMemo(() => holdsLayers(mfgTree), [mfgTree]);
    const designTotalSize = useMemo(() => calculateTotalSize(designFiles), [designFiles]);
    const mfgTotalSize = useMemo(() => calculateTotalSize(mfgFiles), [mfgFiles]);

    if (loading) {
        return (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {[1, 2].map((i) => (
                    <div key={i} className="space-y-4">
                        <Skeleton className="h-8 w-48" />
                        <Skeleton className="h-64 w-full" />
                    </div>
                ))}
            </div>
        );
    }

    return (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <AssetsIntro projectId={projectId} commit={commit ?? null} origins={[designOrigins, mfgOrigins]} />

            {/* Design Outputs */}
            <div className="space-y-4">
                <WorkspaceSectionHeading as="h3" icon={FileText} title="Design Outputs" count={designFiles.length ? formatBytes(designTotalSize) : undefined}>
                    {designHasLayers && (
                        <OutputsViewerButton label="Design Outputs" onOpen={() => setViewing({ type: "design", folder: "" })} />
                    )}
                </WorkspaceSectionHeading>
                <div className="themed-scrollbar border rounded-lg p-4 max-h-[600px] overflow-y-auto">
                    {designError ? (
                        <LoadError error={designError} onRetry={retry} />
                    ) : designFiles.length === 0 ? (
                        <EmptyState icon={Folder} title="No files found" />
                    ) : (
                        <div className="space-y-1">
                            {designTree.map((node) => (
                                <TreeNodeComponent
                                    key={node.path}
                                    node={node}
                                    type="design"
                                    projectId={projectId}
                                    onDownload={handleDownload}
                                    onPreview={handlePreview}
                                    onViewFabrication={(folder, focusFile) => setViewing({ type: "design", folder, focusFile })}
                                    onViewBoard={(path) => setBoard({ type: "design", path })}
                                    modelPreview={modelPreview("design")}
                                    origins={designOrigins}
                                />
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Manufacturing Outputs */}
            <div className="space-y-4">
                <WorkspaceSectionHeading as="h3" icon={Package} title="Manufacturing Outputs" count={mfgFiles.length ? formatBytes(mfgTotalSize) : undefined}>
                    {mfgHasLayers && (
                        <OutputsViewerButton label="Manufacturing Outputs" onOpen={() => setViewing({ type: "manufacturing", folder: "" })} />
                    )}
                </WorkspaceSectionHeading>
                <div className="themed-scrollbar border rounded-lg p-4 max-h-[600px] overflow-y-auto">
                    {mfgError ? (
                        <LoadError error={mfgError} onRetry={retry} />
                    ) : mfgFiles.length === 0 ? (
                        <EmptyState icon={Folder} title="No files found" />
                    ) : (
                        <div className="space-y-1">
                            {mfgTree.map((node) => (
                                <TreeNodeComponent
                                    key={node.path}
                                    node={node}
                                    type="manufacturing"
                                    projectId={projectId}
                                    onDownload={handleDownload}
                                    onPreview={handlePreview}
                                    onViewFabrication={(folder, focusFile) => setViewing({ type: "manufacturing", folder, focusFile })}
                                    onViewBoard={(path) => setBoard({ type: "manufacturing", path })}
                                    modelPreview={modelPreview("manufacturing")}
                                    origins={mfgOrigins}
                                />
                            ))}
                        </div>
                    )}
                </div>
            </div>

            <RepositoryModels projectId={projectId} commit={commit} />

            {reading && (
                <FileDialog
                    path={reading.path}
                    fileUrl={(path) => previewUrl(path, reading.type)}
                    onClose={() => setReading(null)}
                />
            )}
            {board && <BoardFileDialog url={downloadUrl(board.path, board.type)} name={board.path} onClose={() => setBoard(null)} />}
            {viewing && (
                <FabricationDialog
                    source={outputsSource(projectId, viewing.type, viewing.folder, commit)}
                    focusFile={viewing.focusFile}
                    title={viewing.folder || OUTPUTS_LABEL[viewing.type]}
                    onClose={() => setViewing(null)}
                />
            )}
        </div>
    );
}
