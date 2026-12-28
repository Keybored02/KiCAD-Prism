import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
    GitCommit,
    GitBranch,
    Tag,
    Eye,
    Check,
    User,
    Clock,
    Calendar,
    ChevronDown,
    ChevronRight,
    FileText,
    Loader2,
    CircuitBoard,
    Cpu,
    Settings,
    ArrowLeftRight,
    ExternalLink,
    Folder,
    X,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ErrorBoundary } from "@/components/error-boundary";
const DesignComparisonWorkspace = lazy(() =>
    import("./design-comparison/design-comparison-workspace").then((module) => ({
        default: module.DesignComparisonWorkspace,
    }))
);
import {
    applyOpenComparisonParams,
    clearComparisonParams,
    comparisonIsOpen,
    readComparisonUrlState,
} from "./design-comparison/comparison-url";
import { fetchJson } from "@/lib/api";
import { useCachedFetch } from "@/hooks/use-cached-fetch";
import { useWindowedRows } from "@/lib/use-windowed-rows";
import { cn } from "@/lib/utils";
import {
    comparisonPlace,
    movedBetween,
    readVersions,
    selectRevisionSlot,
    type RevisionRef,
} from "./history-comparison-selection";
import { isLocalHeadCommit, localHeadNote } from "./history-head-label";
import { DocumentComparison } from "./document-comparison";
import { CommitFileList, EarlierNameNote, type CommitSummary } from "./history-commit-files";
import { OpenFileAtCommit } from "./open-file-at-commit";
import { byCommit, revisionLabel } from "./project-files/file-filter";
import { HistoryFiles } from "./project-files/history-files";
import { FILES_PARAMS, HistoryViewSwitch, showsFiles } from "./project-files/history-view-switch";
import { inProject, listedFile, projectFileOf, type ProjectFiles } from "./project-files/file-tree";
import type { OpenVisualizer } from "./project-files/selected-file";
import { FileHistoryHeading, FileHistoryNote, fileHistoryContentUrl, type FileHistory, type FileHistoryEntry } from "./file-history";
import { comparesAsDocument, opensUnderName } from "./history-file-open";

interface Release {
    tag: string;
    commit_hash: string;
    full_hash: string;
    date: string;
    message: string;
}

interface KicadChanges {
    sch: number;
    pcb: number;
    pro: number;
    other: number;
}

interface Commit extends FileHistoryEntry {
    hash: string;
    author: string;
    email: string;
    date: string;
    message: string;
    kicad_changes?: KicadChanges;
    /** The project file's name in this commit, when it was not today's. */
    earlier_project_file?: string | null;
    /** The project's folder in this commit. */
    project_folder?: string | null;
    /** In a file's history, false when the project cannot be opened at this commit. */
    project_present?: boolean;
}

interface ReleasesResponse {
    releases: Release[];
    total: number | null;
    has_more: boolean;
    limit: number;
    offset: number;
}

interface CommitsResponse {
    commits: Commit[];
    total: number | null;
    has_more: boolean;
    limit: number;
    offset: number;
    /** The checkout's HEAD, listed or not. */
    head?: string | null;
    /** The rest is only in a file's history. */
    path?: string;
    last_version?: { commit: string; path: string } | null;
    links?: FileHistory["links"];
    in_other_project?: boolean;
    /** The revision this history is of. */
    resolved_ref_sha?: string;
}

const COMMITS_PAGE_SIZE_OPTIONS = [25, 50, 100, 200] as const;
const DEFAULT_COMMITS_PAGE_SIZE = 50;
const RELEASES_PAGE_SIZE = 9;

interface HistoryViewerProps {
    projectId: string;
    branchRef?: string | null;
    onViewCommit: (commitHash: string) => void;
    onOpenVisualizer: OpenVisualizer;
    canCompareDiffs: boolean;
    canComment: boolean;
    active?: boolean;
}

function formatDate(isoDate: string): string {
    const date = new Date(isoDate);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    if (diffDays === 0) return "Today";
    if (diffDays === 1) return "Yesterday";
    if (diffDays < 7) return `${diffDays} days ago`;
    if (diffDays < 30) return `${Math.floor(diffDays / 7)} weeks ago`;
    if (diffDays < 365) return `${Math.floor(diffDays / 30)} months ago`;
    return date.toLocaleDateString();
}

// Small chip indicating that a commit (or file) touched N items of a given
// kind. Renders nothing when count is 0 so rows without that kind of change
// stay compact.
function KicadChip({ icon: Icon, label, count, color }: {
    icon: typeof FileText; label: string; count: number; color: string;
}) {
    if (count <= 0) return null;
    return (
        <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-muted text-[10px] font-medium leading-none ${color}`}
            title={`${count} ${label.toLowerCase()} file${count > 1 ? "s" : ""} changed`}
        >
            <Icon className="h-3 w-3" />
            {count > 1 ? <span className="font-mono">{count}</span> : null}
        </span>
    );
}

// The checkout can be ahead of the listed branch tip. This marks the row that
// is actually checked out, without making the remote tip look like HEAD.
function LocalHeadMarker() {
    return (
        <Badge className="h-5 px-2" title="This commit is checked out in the project's local clone">
            Local HEAD
        </Badge>
    );
}

interface CommitItemProps {
    commit: Commit;
    projectId: string;
    commitUi: CommitUiStore;
    onViewCommit: (hash: string) => void;
    onOpenVisualizer: OpenVisualizer;
    isBase: boolean;
    isCompare: boolean;
    onSetBase: () => void;
    onSetCompare: () => void;
    selectable: boolean;
    // The commit named in the URL: ringed and scrolled into view on mount.
    highlighted?: boolean;
    // The checkout's HEAD, when it differs from the listed branch tip.
    isLocalHead?: boolean;
    // The revision whose history this is: a commit from before the project moved folder is read through it.
    historySha: string | null;
    // Set when the list is one file's history.
    fileHistory: FileHistory | null;
    // With it, the project file as far as the list of files tells.
    /** Undefined for a file that is not the project's. */
    projectFile: string | null | undefined;
    /** The files that were listed, if they were. */
    files: ProjectFiles | null;
}

function OpenInKiCadButton({ projectId, commit }: { projectId: string; commit: Commit }) {
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 w-6 p-0"
                    onClick={() => {
                        // Fires a prism:// link the local agent handles: it finds the
                        // project, clones it if missing, and moves the working tree to this
                        // commit, refusing if that would destroy uncommitted work. Silently
                        // ignored if the agent isn't installed.
                        window.location.href = `prism://open/${projectId}?commit=${commit.full_hash}`;
                    }}
                    aria-label={`Open commit ${commit.hash} in KiCad`}
                >
                    <ExternalLink className="h-3 w-3" />
                </Button>
            </TooltipTrigger>
            <TooltipContent>Open this version in KiCad (requires the Prism agent)</TooltipContent>
        </Tooltip>
    );
}

/**
 * What a commit row keeps while the list is open. A long page unmounts the rows
 * that scroll out of view, so the viewer holds this and a row that comes back
 * restores it: whether it is expanded and the file summary it loaded.
 */
type CommitUiStore = Map<string, { expanded: boolean; summary: CommitSummary | null }>;

function CommitItem({
    commit,
    projectId,
    commitUi,
    onViewCommit,
    onOpenVisualizer,
    isBase,
    isCompare,
    onSetBase,
    onSetCompare,
    selectable,
    highlighted = false,
    isLocalHead = false,
    historySha,
    fileHistory,
    projectFile,
    files,
}: CommitItemProps) {
    const rowRef = useRef<HTMLDivElement | null>(null);
    // Bring the URL-named commit into view once, when it first mounts as highlighted.
    // Not tied to every render: re-scrolling as the user reads the list would fight them.
    useEffect(() => {
        if (highlighted) {
            rowRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const [copied, setCopied] = useState(false);
    const saved = commitUi.get(commit.full_hash);
    const [expanded, setExpanded] = useState(saved?.expanded ?? false);
    const [summary, setSummary] = useState<CommitSummary | null>(saved?.summary ?? null);
    const [summaryLoading, setSummaryLoading] = useState(false);
    const [summaryError, setSummaryError] = useState<string | null>(null);
    const summaryAbortRef = useRef<AbortController | null>(null);
    const summaryRequest = useRef<Promise<CommitSummary | null> | null>(null);
    const mountedRef = useRef(true);
    const earlierName = commit.earlier_project_file;
    const historyRef = earlierName ? historySha : null;
    // A document needs only its own content, whether or not the project can be opened.
    const comparesDocument = fileHistory !== null && comparesAsDocument(fileHistory.path);
    const canOpenProject = earlierName ? opensUnderName(earlierName) : commit.project_present !== false;

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(commit.full_hash);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch (error) {
            console.warn("Failed to copy commit hash", error);
        }
    };

    const readSummary = useCallback(async (): Promise<CommitSummary | null> => {
        setSummaryLoading(true);
        setSummaryError(null);
        const controller = new AbortController();
        summaryAbortRef.current = controller;
        try {
            const data = await fetchJson<CommitSummary>(
                `/api/projects/${projectId}/commits/${commit.full_hash}/summary${historyRef ? `?ref=${historyRef}` : ""}`,
                { signal: controller.signal },
                "Failed to load commit summary"
            );
            if (mountedRef.current) setSummary(data);
            return data;
        } catch (e) {
            if (e instanceof DOMException && e.name === "AbortError") return null;
            if (mountedRef.current) {
                setSummaryError(e instanceof Error ? e.message : "Failed to load");
            }
            return null;
        } finally {
            summaryRequest.current = null;
            if (mountedRef.current) setSummaryLoading(false);
            if (summaryAbortRef.current === controller) {
                summaryAbortRef.current = null;
            }
        }
    }, [projectId, commit.full_hash, historyRef]);

    const loadSummary = useCallback(async () => {
        if (summary) return summary;
        summaryRequest.current ??= readSummary();
        return summaryRequest.current;
    }, [readSummary, summary]);

    // The file changed in this commit, so the commit's summary says it.
    // The files that are listed say it at once; reading the commit's changes takes seconds in a large repository.
    const isOutsideDesign = async (path: string) => listedFile(files, path)?.outside_design
        ?? Boolean((await loadSummary())?.files.find((file) => file.path === path)?.outside_design);

    const commitHash = commit.full_hash;
    useEffect(() => {
        commitUi.set(commitHash, { expanded, summary });
    }, [commitUi, commitHash, expanded, summary]);

    const handleExpand = () => {
        const next = !expanded;
        setExpanded(next);
        if (next) void loadSummary();
    };

    useEffect(() => {
        mountedRef.current = true;
        // A row restored expanded without its summary (it left before the read finished) reads it again.
        if (expanded && !summary) void loadSummary();
        return () => {
            mountedRef.current = false;
            summaryAbortRef.current?.abort();
        };
        // Once, on mount.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
        <div
            ref={rowRef}
            className={`border rounded-lg transition-colors ${
                highlighted
                    ? "border-primary ring-1 ring-primary bg-primary/5"
                    : isBase || isCompare
                        ? "border-primary/50 bg-primary/5"
                        : "hover:bg-muted/50"
            }`}
        >
            <div className="flex items-start gap-3 p-4">
                <div className="flex-shrink-0 mt-1 flex items-center justify-center">
                    <GitCommit className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 mb-2">
                        <div className="flex min-w-0 flex-1 basis-48 items-center gap-2">
                            <button
                                type="button"
                                className="text-sm font-medium leading-relaxed text-left hover:underline flex items-center gap-1.5 min-w-0"
                                onClick={handleExpand}
                                aria-expanded={expanded}
                            >
                                {expanded
                                    ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                    : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                                <span className="truncate">{(commit.message || "").split('\n')[0]}</span>
                            </button>
                            {isLocalHead && <LocalHeadMarker />}
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <button
                                        type="button"
                                        className="flex items-center gap-1 rounded bg-muted px-2 py-1 font-mono text-xs hover:bg-muted-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                        onClick={handleCopy}
                                        aria-label={`Copy full commit hash ${commit.full_hash}`}
                                    >
                                        {copied
                                            ? <Check className="h-3 w-3 text-success" />
                                            : commit.hash}
                                    </button>
                                </TooltipTrigger>
                                <TooltipContent>
                                    {copied ? "Copied" : "Click to copy full hash"}
                                </TooltipContent>
                            </Tooltip>
                            {fileHistory && (
                                <OpenFileAtCommit
                                    projectId={projectId}
                                    revision={historySha}
                                    entry={commit}
                                    history={fileHistory}
                                    projectFile={canOpenProject ? earlierName ?? projectFile : undefined}
                                    isOutsideDesign={isOutsideDesign}
                                    onOpenVisualizer={({ tab, page }) => onOpenVisualizer(commit.full_hash, tab, page)}
                                />
                            )}
                            {canOpenProject && (
                                <>
                                    {!fileHistory && (
                                        <Tooltip>
                                            <TooltipTrigger asChild>
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    className="h-6 w-6 p-0"
                                                    onClick={() => onOpenVisualizer(commit.full_hash)}
                                                    aria-label={`Open commit ${commit.hash} in the visualizer`}
                                                >
                                                    <Eye className="h-3 w-3" />
                                                </Button>
                                            </TooltipTrigger>
                                            <TooltipContent>Open this commit in the visualizer</TooltipContent>
                                        </Tooltip>
                                    )}
                                    {/* The agent opens the project file by its name of today. */}
                                    {!earlierName && <OpenInKiCadButton projectId={projectId} commit={commit} />}
                                </>
                            )}
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-6 w-6 p-0"
                                        onClick={() => onViewCommit(commit.full_hash)}
                                        aria-label={`View commit ${commit.hash} in history`}
                                    >
                                        <GitBranch className="h-3 w-3" />
                                    </Button>
                                </TooltipTrigger>
                                <TooltipContent>View this commit in history</TooltipContent>
                            </Tooltip>
                            {selectable && (comparesDocument ? !commit.removed : canOpenProject) && (
                                <>
                                    <Button
                                        variant={isBase ? "secondary" : "ghost"}
                                        size="sm"
                                        className="h-6 px-2 text-[10px]"
                                        onClick={onSetBase}
                                        disabled={isCompare}
                                        aria-pressed={isBase}
                                    >
                                        Base
                                    </Button>
                                    <Button
                                        variant={isCompare ? "secondary" : "ghost"}
                                        size="sm"
                                        className="h-6 px-2 text-[10px]"
                                        onClick={onSetCompare}
                                        disabled={isBase}
                                        aria-pressed={isCompare}
                                    >
                                        Compare
                                    </Button>
                                </>
                            )}
                        </div>
                    </div>
                    {fileHistory && (
                        <FileHistoryNote entry={commit} history={fileHistory} />
                    )}
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                        <div className="flex items-center gap-1">
                            <User className="h-3 w-3" />
                            {commit.author || "Unknown"}
                        </div>
                        {earlierName && <EarlierNameNote name={earlierName} />}
                        {commit.kicad_changes && (
                            <div className="flex items-center gap-1">
                                <KicadChip icon={CircuitBoard} label="Schematic" count={commit.kicad_changes.sch} color="text-primary" />
                                <KicadChip icon={Cpu} label="PCB" count={commit.kicad_changes.pcb} color="text-success" />
                                <KicadChip icon={Settings} label="Project" count={commit.kicad_changes.pro} color="text-muted-foreground" />
                            </div>
                        )}
                        <div className="flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {formatDate(commit.date)}
                        </div>
                    </div>
                </div>
            </div>

            {/* Expandable changed-file summary. */}
            {expanded && (
                <div className="border-t px-4 py-3 space-y-1">
                    {summaryLoading && (
                        <div className="flex items-center gap-2 text-xs text-muted-foreground py-1">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Loading changes…
                        </div>
                    )}
                    {summaryError && (
                        <div className="flex items-center justify-between gap-3 rounded-md border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                            <span>{summaryError}</span>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-6 shrink-0 px-2 text-[10px]"
                                onClick={() => void loadSummary()}
                            >
                                Try again
                            </Button>
                        </div>
                    )}
                    {summary && (
                        <CommitFileList
                            files={summary.files}
                            projectId={projectId}
                            commitHash={commit.full_hash}
                            onOpenVisualizer={onOpenVisualizer}
                            earlierName={earlierName}
                            historyRef={historyRef}
                        />
                    )}
                </div>
            )}
        </div>
    );
}

// react-doctor-disable-next-line no-giant-component - virtualized list with inline filter and preview wiring
export function HistoryViewer({
    projectId,
    branchRef,
    onViewCommit,
    onOpenVisualizer,
    canCompareDiffs,
    canComment,
    active = true,
}: HistoryViewerProps) {
    const [searchParams, setSearchParams] = useSearchParams();
    const comparisonUrl = useMemo(
        () => readComparisonUrlState(searchParams),
        [searchParams],
    );
    // A commit named in the URL (?commit=<sha>) is the one to highlight and scroll to,
    // e.g. when the KiCad plugin opens "the commit I'm on". Distinct from the comparison
    // base/compare shas above, which drive the diff, not selection.
    const highlightedCommit = searchParams.get("commit");
    // A file named in the URL (?file=<path in the repository>) lists only its commits,
    // up to the commit being viewed if there is one.
    const file = searchParams.get("file");
    // The Files view can also name a folder (?folder=<path in the repository>).
    const filesView = showsFiles(searchParams);
    const folder = (filesView && !file && searchParams.get("folder")) || null;
    const selectedPath = file ?? folder;
    const listRef = (selectedPath && highlightedCommit) || branchRef;
    const [commitsPage, setCommitsPage] = useState(0);
    const [pagedPath, setPagedPath] = useState(selectedPath);
    if (pagedPath !== selectedPath) {
        setPagedPath(selectedPath);
        setCommitsPage(0);
    }
    const [commitsPageSize, setCommitsPageSize] = useState(DEFAULT_COMMITS_PAGE_SIZE);
    const [releasesPage, setReleasesPage] = useState(0);
    const commitListRef = useRef<HTMLDivElement | null>(null);
    const [commitUi] = useState<CommitUiStore>(() => new Map());
    const [branchTipSha, setBranchTipSha] = useState<string | null>(null);
    const [copiedReleaseTag, setCopiedReleaseTag] = useState<string | null>(null);
    const [baseRevision, setBaseRevision] = useState<RevisionRef | null>(() => {
        const sha = comparisonUrl.base;
        return sha ? { sha, label: sha.slice(0, 10), kind: "commit" } : null;
    });
    const [compareRevision, setCompareRevision] = useState<RevisionRef | null>(() => {
        const sha = comparisonUrl.compare;
        return sha ? { sha, label: sha.slice(0, 10), kind: "commit" } : null;
    });
    const cannotCompare = !(file && comparesAsDocument(file)) && movedBetween(baseRevision, compareRevision);
    // URL is the single open/close signal. Do not flip a local showDiff flag
    // before base/compare land — that raced the workspace URL watcher and
    // immediately closed the review.
    const showDiff = comparisonIsOpen(comparisonUrl);

    useEffect(() => {
        if (comparisonUrl.base) {
            setBaseRevision((current) =>
                current?.sha === comparisonUrl.base
                    ? current
                    : {
                        sha: comparisonUrl.base!,
                        label: comparisonUrl.base!.slice(0, 10),
                        kind: "commit",
                    },
            );
        }
        if (comparisonUrl.compare) {
            setCompareRevision((current) =>
                current?.sha === comparisonUrl.compare
                    ? current
                    : {
                        sha: comparisonUrl.compare!,
                        label: comparisonUrl.compare!.slice(0, 10),
                        kind: "commit",
                    },
            );
        }
    }, [comparisonUrl]);

    const closeComparison = useCallback(() => {
        setSearchParams((current) => clearComparisonParams(current), {
            replace: true,
        });
    }, [setSearchParams]);

    const clearComparisonSelection = useCallback(() => {
        setBaseRevision(null);
        setCompareRevision(null);
        setSearchParams((current) => clearComparisonParams(current), {
            replace: true,
        });
    }, [setSearchParams]);

    // Selected on its own, a document is compared by itself and not with the design.
    const comparedDocument = file !== null && comparesAsDocument(file) ? file : null;
    const versions = comparedDocument ? readVersions(searchParams) : null;

    const openComparison = useCallback((base: RevisionRef, compare: RevisionRef) => {
        setBaseRevision(base);
        setCompareRevision(compare);
        if (comparedDocument) {
            setSearchParams((current) => {
                const next = new URLSearchParams(current);
                next.set("versions", `${base.sha}..${compare.sha}`);
                return next;
            }, { replace: true });
            return;
        }
        setSearchParams(
            (current) =>
                applyOpenComparisonParams(current, {
                    base: base.sha,
                    compare: compare.sha,
                    // Chosen in the history of a board or a sheet, they are compared there.
                    ...comparisonPlace(compare.path ?? base.path, compare.folder),
                }),
            { replace: true },
        );
    }, [comparedDocument, setSearchParams]);

    const setRevision = (slot: "base" | "compare", revision: RevisionRef) => {
        if (!canCompareDiffs) return;
        const next = selectRevisionSlot(
            baseRevision,
            compareRevision,
            slot,
            revision,
        );
        setBaseRevision(next.base);
        setCompareRevision(next.compare);
    };

    const handleViewCommitLocal = useCallback((commitHash: string) => {
        setSearchParams((current) => {
            const next = new URLSearchParams(current);
            next.set("section", "history");
            next.set("commit", commitHash);
            for (const name of ["show", ...FILES_PARAMS]) next.delete(name);
            return next;
        }, { replace: true });
        onViewCommit(commitHash);
    }, [onViewCommit, setSearchParams]);

    const handleCopyReleaseHash = useCallback(async (tag: string, fullHash: string) => {
        try {
            await navigator.clipboard.writeText(fullHash);
            setCopiedReleaseTag(tag);
            setTimeout(() => setCopiedReleaseTag((current) => current === tag ? null : current), 2000);
        } catch (error) {
            console.warn("Failed to copy release hash", error);
        }
    }, []);

    const releaseQuery = new URLSearchParams();
    if (branchRef) releaseQuery.set("ref", branchRef);
    releaseQuery.set("limit", String(RELEASES_PAGE_SIZE));
    releaseQuery.set("offset", String(releasesPage * RELEASES_PAGE_SIZE));
    releaseQuery.set("include_total", "false");
    // One file's history has no releases, except beside the files.
    const showsReleases = !file || filesView;
    const releasesRead = useCachedFetch<ReleasesResponse>(
        showsReleases ? `/api/projects/${projectId}/releases?${releaseQuery}` : null, "Failed to load releases", active,
    );
    const releases = showsReleases ? releasesRead.data?.releases ?? [] : [];
    const releasesHasMore = Boolean(releasesRead.data?.has_more);

    const commitQuery = new URLSearchParams();
    if (listRef) commitQuery.set("ref", listRef);
    commitQuery.set("limit", String(commitsPageSize));
    commitQuery.set("offset", String(commitsPage * commitsPageSize));
    if (file) commitQuery.set("path", file);
    else commitQuery.set("include_total", "false");
    if (folder) commitQuery.set("folder", folder);
    const commitsRead = useCachedFetch<CommitsResponse>(
        `/api/projects/${projectId}/${file ? "file-history" : "commits"}?${commitQuery}`, "Failed to load commits", active,
    );
    const page = commitsRead.data;
    const commits = useMemo(() => page?.commits ?? [], [page]);
    const commitsHasMore = Boolean(page?.has_more);
    // The revision the list resolved to, and the checkout's HEAD, which rides
    // along with every page: it need not be listed at all.
    const historySha = page?.resolved_ref_sha ?? null;
    const localHeadSha = page?.head ?? null;
    // Of the list on screen, which is still the last one while another loads.
    const fileHistory = useMemo<FileHistory | null>(() => page && commitsRead.url?.includes("/file-history?") ? {
        path: page.path ?? "",
        links: page.links ?? [],
        in_other_project: Boolean(page.in_other_project),
    } : null, [page, commitsRead.url]);
    if (page && !commitsRead.busy && commitsPage === 0 && !selectedPath) {
        const tip = commits[0]?.full_hash ?? null;
        if (tip !== branchTipSha) setBranchTipSha(tip);
    }

    // The files are read when they are shown, or about to be.
    const [filesSoon, setFilesSoon] = useState(false);
    const filesRevision = highlightedCommit ?? branchRef;
    const filesQuery = new URLSearchParams();
    if (filesRevision) filesQuery.set("commit", filesRevision);
    // The list starts from the project's folder, or from one around it (?root=/<path in the repository>).
    const filesRoot = searchParams.get("root");
    if (filesRoot !== null) filesQuery.set("folder", filesRoot.replace(/^\//, ""));
    const filesRead = useCachedFetch<ProjectFiles>(
        filesView || filesSoon ? `/api/projects/${projectId}/project-files?${filesQuery}` : null, "Failed to load the files", active,
    );
    const last = fileHistory && page?.last_version;
    const lastVersion = last ? {
        name: last.path.slice(last.path.lastIndexOf("/") + 1),
        url: fileHistoryContentUrl(projectId, historySha, { full_hash: last.commit }, fileHistory),
    } : null;
    const releaseRevisions = byCommit(releases.map((release) => ({ sha: release.full_hash, label: release.tag })));
    const baseIsRelease = releaseRevisions.some((release) => release.sha === baseRevision?.sha);
    let projectFile: string | null | undefined = null;
    if (filesRead.data) {
        const outside = file !== null && inProject(filesRead.data.project_folder, file) === null;
        projectFile = outside ? undefined : projectFileOf(filesRead.data);
    }
    const error = [showsReleases ? releasesRead.error : undefined, commitsRead.error].filter(Boolean).join(". ") || null;

    // Coming to a file or to the files, not switching to them, shows them: they are below the releases.
    const listSectionRef = useRef<HTMLDivElement | null>(null);
    const ready = commitsRead.url !== null && (!showsReleases || releasesRead.url !== null);
    useEffect(() => {
        if (active && ready && (filesView || file)) listSectionRef.current?.scrollIntoView({ block: "start" });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active, ready]);

    // A long page renders only the commits near the viewport; the commit the URL
    // names stays mounted so it can scroll itself into view.
    const highlightedIndex = highlightedCommit
        ? commits.findIndex((commit) => commit.full_hash === highlightedCommit)
        : -1;
    const shownCommits = useWindowedRows(commits.length, commitListRef, highlightedIndex);

    if (!ready) {
        return (
            <div className="space-y-6">
                <Skeleton className="h-32 w-full" />
                <Skeleton className="h-64 w-full" />
            </div>
        );
    }

    const versionOf = (path: string, sha: string) => {
        const chosen = [baseRevision, compareRevision].find((revision) => revision?.sha === sha);
        const message = commits.find((commit) => commit.full_hash === sha)?.message.split("\n")[0];
        return {
            label: chosen?.label ?? (message || revisionLabel(releaseRevisions, sha)),
            url: fileHistoryContentUrl(projectId, historySha, { full_hash: sha }, { path }),
        };
    };

    const headNotice = selectedPath ? null : localHeadNote(
        branchTipSha,
        localHeadSha,
        commits.map((commit) => commit.full_hash),
    );

    return (
        <div className="space-y-8">
            {error && (
                <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-2 text-sm text-destructive">
                    {error}
                </div>
            )}

            {/* Design Comparison Workspace */}
            {active && showDiff && baseRevision && compareRevision && (
                // Contained separately from the commit list: a comparison that
                // throws should still leave the reviewer their history, and the
                // revision pair they picked is what to retry on.
                <ErrorBoundary
                    label="the design comparison"
                    resetKeys={[projectId, baseRevision.sha, compareRevision.sha]}
                >
                    <Suspense fallback={<Skeleton className="h-full w-full" />}>
                        <DesignComparisonWorkspace
                            projectId={projectId}
                            base={baseRevision.sha}
                            head={compareRevision.sha}
                            branchTipSha={branchTipSha}
                            canComment={canComment}
                            onClose={closeComparison}
                        />
                    </Suspense>
                </ErrorBoundary>
            )}

            {active && comparedDocument && versions && (
                <DocumentComparison
                    name={comparedDocument.slice(comparedDocument.lastIndexOf("/") + 1)}
                    base={versionOf(comparedDocument, versions[0])}
                    compare={versionOf(comparedDocument, versions[1])}
                    onClose={() => setSearchParams((current) => {
                        const next = new URLSearchParams(current);
                        next.delete("versions");
                        return next;
                    }, { replace: true })}
                />
            )}

            {/* Releases Section */}
            {releases.length > 0 && (
                <div className="space-y-4">
                    <h3 className="text-xl font-semibold flex items-center gap-2">
                        <Tag className="h-5 w-5" />
                        Releases
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {releases.map((release) => (
                            <div
                                key={release.tag}
                                className="border rounded-lg p-4 hover:bg-muted/50 transition-colors"
                            >
                                <div className="flex items-start justify-between mb-2">
                                    <div className="flex items-center gap-2">
                                        <Tag className="h-4 w-4 text-success" />
                                        <span className="font-semibold">{release.tag}</span>
                                    </div>
                                    <div className="flex items-center gap-1">
                                        <Tooltip>
                                            <TooltipTrigger asChild>
                                                <button
                                                    type="button"
                                                    className="flex items-center gap-1 rounded bg-muted px-2 py-1 font-mono text-xs hover:bg-muted-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                                    onClick={() => handleCopyReleaseHash(release.tag, release.full_hash)}
                                                    aria-label={`Copy full release commit hash ${release.full_hash}`}
                                                >
                                                    {copiedReleaseTag === release.tag
                                                        ? <Check className="h-3 w-3 text-success" />
                                                        : release.commit_hash}
                                                </button>
                                            </TooltipTrigger>
                                            <TooltipContent>
                                                {copiedReleaseTag === release.tag ? "Copied" : "Click to copy full hash"}
                                            </TooltipContent>
                                        </Tooltip>
                                        <Tooltip>
                                            <TooltipTrigger asChild>
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    className="h-6 w-6 p-0"
                                                    onClick={() => onOpenVisualizer(release.full_hash)}
                                                    aria-label={`Open release ${release.tag} in the visualizer`}
                                                >
                                                    <Eye className="h-3 w-3" />
                                                </Button>
                                            </TooltipTrigger>
                                            <TooltipContent>Open this release in the visualizer</TooltipContent>
                                        </Tooltip>
                                        <Tooltip>
                                            <TooltipTrigger asChild>
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    className="h-6 w-6 p-0"
                                                    onClick={() => handleViewCommitLocal(release.full_hash)}
                                                    aria-label={`View release ${release.tag} in history`}
                                                >
                                                    <GitBranch className="h-3 w-3" />
                                                </Button>
                                            </TooltipTrigger>
                                            <TooltipContent>View this release in history</TooltipContent>
                                        </Tooltip>
                                    </div>
                                </div>
                                <p className="text-sm text-muted-foreground mb-2 line-clamp-2">
                                    {release.message || "No description"}
                                </p>
                                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                                    <Calendar className="h-3 w-3" />
                                    {formatDate(release.date)}
                                </div>
                                {canCompareDiffs && (
                                    <div className="mt-4 flex justify-end gap-1.5">
                                        <Button
                                            variant={baseRevision?.sha === release.full_hash ? "secondary" : "outline"}
                                            size="sm"
                                            className="h-6 px-2.5 text-xs"
                                            disabled={compareRevision?.sha === release.full_hash}
                                            onClick={() => setRevision("base", {
                                                sha: release.full_hash,
                                                label: release.tag,
                                                kind: "release",
                                            })}
                                        >
                                            Base
                                        </Button>
                                        <Button
                                            variant={compareRevision?.sha === release.full_hash ? "secondary" : "outline"}
                                            size="sm"
                                            className="h-6 px-2.5 text-xs"
                                            disabled={baseRevision?.sha === release.full_hash}
                                            onClick={() => setRevision("compare", {
                                                sha: release.full_hash,
                                                label: release.tag,
                                                kind: "release",
                                            })}
                                        >
                                            Compare
                                        </Button>
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                    {(releasesPage > 0 || releasesHasMore) && (
                        <div className="flex items-center justify-between pt-2">
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={releasesPage <= 0}
                                onClick={() => setReleasesPage((page) => Math.max(0, page - 1))}
                            >
                                Previous
                            </Button>
                            <span className="text-xs text-muted-foreground">
                                Page {releasesPage + 1}
                            </span>
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={!releasesHasMore}
                                onClick={() => setReleasesPage((page) => page + 1)}
                            >
                                Next
                            </Button>
                        </div>
                    )}
                </div>
            )}

            {/* Commits Section */}
            <div ref={listSectionRef} className="space-y-4">
                <div className="flex items-center justify-between">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <h3 className="text-xl font-semibold flex items-center gap-2">
                            {filesView ? <Folder className="h-5 w-5" /> : <GitCommit className="h-5 w-5" />}
                            {filesView ? "Files" : "Commits"}
                        </h3>
                        <HistoryViewSwitch onFilesSoon={() => setFilesSoon(true)} />
                    </div>
                    <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground">Per page</span>
                        <Select
                            value={String(commitsPageSize)}
                            onValueChange={(value) => {
                                setCommitsPageSize(Number(value));
                                setCommitsPage(0);
                            }}
                        >
                            <SelectTrigger size="sm" className="w-20" aria-label="Commits per page">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {COMMITS_PAGE_SIZE_OPTIONS.map((size) => (
                                    <SelectItem key={size} value={String(size)}>
                                        {size}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                </div>

                {file && !filesView && (
                    <FileHistoryHeading
                        path={file}
                        onClear={() => setSearchParams((current) => {
                            const next = new URLSearchParams(current);
                            next.delete("file");
                            return next;
                        })}
                    />
                )}

                <HistoryFiles
                    projectId={projectId}
                    files={filesRead}
                    shown={filesView}
                    revisions={baseRevision && !baseIsRelease ? [...releaseRevisions, baseRevision] : releaseRevisions}
                    lastVersion={lastVersion}
                    onOpenVisualizer={onOpenVisualizer}
                    onCompare={canCompareDiffs ? (base, head, path) => {
                        const folder = filesRead.data?.project_folder;
                        openComparison(
                            { sha: base, label: revisionLabel(releaseRevisions, base), kind: "commit" },
                            { sha: head, label: head.slice(0, 7), kind: "commit", folder, path },
                        );
                    } : undefined}
                >
                    <div
                        aria-busy={commitsRead.busy || undefined}
                        className={cn("space-y-4", commitsRead.busy && "opacity-60 transition-opacity delay-150")}
                    >
                        {headNotice && (
                            <p className="text-xs text-muted-foreground">{headNotice}</p>
                        )}

                        {commits.length === 0 ? (
                            <p className="text-sm text-muted-foreground text-center py-8">
                                No commits found
                            </p>
                        ) : (
                            <div ref={commitListRef}>
                                {shownCommits.before > 0 ? (
                                    <div aria-hidden="true" style={{ height: shownCommits.before }} />
                                ) : null}
                                {commits.slice(shownCommits.start, shownCommits.end).map((commit, offset) => (
                                    <div
                                        key={commit.full_hash}
                                        data-row
                                        className={shownCommits.start + offset < commits.length - 1 ? "pb-3" : undefined}
                                    >
                                        <CommitItem
                                            commit={commit}
                                            projectId={projectId}
                                            commitUi={commitUi}
                                            onViewCommit={handleViewCommitLocal}
                                            onOpenVisualizer={onOpenVisualizer}
                                            isBase={baseRevision?.sha === commit.full_hash}
                                            isCompare={compareRevision?.sha === commit.full_hash}
                                            isLocalHead={isLocalHeadCommit(commit.full_hash, branchTipSha, localHeadSha)}
                                            highlighted={highlightedCommit === commit.full_hash}
                                            historySha={historySha}
                                            fileHistory={fileHistory}
                                            projectFile={projectFile}
                                            files={filesRead.data ?? null}
                                            onSetBase={() => setRevision("base", {
                                                sha: commit.full_hash,
                                                label: commit.message.split("\n")[0] || commit.hash,
                                                kind: "commit",
                                                folder: commit.project_folder,
                                                path: commit.path,
                                            })}
                                            onSetCompare={() => setRevision("compare", {
                                                sha: commit.full_hash,
                                                label: commit.message.split("\n")[0] || commit.hash,
                                                kind: "commit",
                                                folder: commit.project_folder,
                                                path: commit.path,
                                            })}
                                            selectable={canCompareDiffs}
                                        />
                                    </div>
                                ))}
                                {shownCommits.after > 0 ? (
                                    <div aria-hidden="true" style={{ height: shownCommits.after }} />
                                ) : null}
                            </div>
                        )}
                        {fileHistory?.in_other_project && !commitsHasMore && (
                            <p className="text-xs text-muted-foreground">
                                Part of this file&apos;s history is in another project.
                            </p>
                        )}
                        {(commitsPage > 0 || commitsHasMore) && (
                            <div className="flex items-center justify-between pt-2">
                                <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={commitsPage <= 0}
                                    onClick={() => setCommitsPage((page) => Math.max(0, page - 1))}
                                >
                                    Previous
                                </Button>
                                <span className="text-xs text-muted-foreground">
                                    Page {commitsPage + 1}
                                </span>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={!commitsHasMore}
                                    onClick={() => setCommitsPage((page) => page + 1)}
                                >
                                    Next
                                </Button>
                            </div>
                        )}
                    </div>
                </HistoryFiles>
            </div>
            {canCompareDiffs && (baseRevision || compareRevision) && (
                <div className="sticky bottom-3 z-20 flex flex-wrap items-center gap-2 rounded-lg border bg-background/95 p-3 shadow-lg backdrop-blur">
                    <ArrowLeftRight className="h-4 w-4 text-muted-foreground" />
                    <div className="min-w-0 flex-1 text-xs">
                        <span className="text-muted-foreground">Base: </span>
                        <span className="font-medium">{baseRevision?.label ?? "Choose Base below"}</span>
                        <span className="mx-2 text-muted-foreground">→</span>
                        <span className="text-muted-foreground">Compare: </span>
                        <span className="font-medium">{compareRevision?.label ?? "Choose Compare below"}</span>
                        {cannotCompare && (
                            <p className="mt-1 text-warning">
                                The project was in another folder in one of these commits, so they can&apos;t be compared.
                            </p>
                        )}
                    </div>
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={!baseRevision || !compareRevision || baseRevision.sha === compareRevision.sha}
                        onClick={() => {
                            const currentBase = baseRevision;
                            setBaseRevision(compareRevision);
                            setCompareRevision(currentBase);
                        }}
                    >
                        Swap
                    </Button>
                    <Button
                        size="sm"
                        disabled={!baseRevision || !compareRevision || baseRevision.sha === compareRevision.sha
                            || cannotCompare}
                        onClick={() => {
                            if (baseRevision && compareRevision) {
                                openComparison(baseRevision, compareRevision);
                            }
                        }}
                    >
                        Open comparison
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={clearComparisonSelection}
                        aria-label="Clear comparison"
                    >
                        <X className="h-4 w-4" />
                    </Button>
                </div>
            )}
        </div>
    );
}
