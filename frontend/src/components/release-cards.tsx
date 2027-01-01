import { useCallback, useState } from "react";
import { Calendar, Check, ExternalLink, Eye, GitBranch, ShieldCheck, Tag } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatAge, formatDateTime } from "@/lib/format-date";
import type { RevisionRef } from "./history-comparison-selection";
import { releaseBuildLink, useForgeReleases, type Release, type ReleaseBuild } from "./releases";

const APPROVAL_LABELS: Record<string, string> = { designer: "Designer", qa: "QA" };

interface ReleaseCardsProps {
    projectId: string;
    releases: Release[];
    onOpenVisualizer: (commitHash: string) => void;
    onViewCommit: (commitHash: string) => void;
    selectable: boolean;
    baseSha?: string;
    compareSha?: string;
    onSetRevision: (slot: "base" | "compare", revision: RevisionRef) => void;
}

/** One card for each release. A published one opens its build, and says who approved it. */
export function ReleaseCards({ projectId, releases, ...actions }: ReleaseCardsProps) {
    const onForge = useForgeReleases(projectId, releases.some((release) => release.build));
    return (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {releases.map((release) => {
                const forge = onForge?.get(release.tag);
                return (
                    <ReleaseCard
                        key={release.tag}
                        release={release}
                        forgeUrl={forge?.url || release.build?.forge_url || ""}
                        deleted={forge?.state === "deleted"}
                        {...actions}
                    />
                );
            })}
        </div>
    );
}

function ReleaseCard({ release, forgeUrl, deleted, onOpenVisualizer, onViewCommit, selectable, baseSha, compareSha, onSetRevision }: {
    release: Release;
    forgeUrl: string;
    deleted: boolean;
} & Omit<ReleaseCardsProps, "projectId" | "releases">) {
    const revision: RevisionRef = { sha: release.full_hash, label: release.tag, kind: "release" };
    return (
        <div className="flex flex-col border rounded-lg p-4 hover:bg-muted/50 transition-colors">
            <div className="flex items-start justify-between gap-2 mb-2">
                <ReleaseName release={release} />
                <div className="flex shrink-0 items-center gap-1">
                    <CopyHashButton release={release} />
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
                                onClick={() => onViewCommit(release.full_hash)}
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
            <div className="flex items-center gap-1 text-xs text-muted-foreground" title={formatDateTime(release.date)}>
                <Calendar className="h-3 w-3" />
                {formatAge(release.date)}
            </div>
            {release.build && <PublishedBuild build={release.build} forgeUrl={forgeUrl} deleted={deleted} />}
            {selectable && (
                <div className="mt-auto flex justify-end gap-1.5 pt-4">
                    <Button
                        variant={baseSha === release.full_hash ? "secondary" : "outline"}
                        size="sm"
                        className="h-6 px-2.5 text-xs"
                        disabled={compareSha === release.full_hash}
                        onClick={() => onSetRevision("base", revision)}
                    >
                        Base
                    </Button>
                    <Button
                        variant={compareSha === release.full_hash ? "secondary" : "outline"}
                        size="sm"
                        className="h-6 px-2.5 text-xs"
                        disabled={baseSha === release.full_hash}
                        onClick={() => onSetRevision("compare", revision)}
                    >
                        Compare
                    </Button>
                </div>
            )}
        </div>
    );
}

function ReleaseName({ release }: { release: Release }) {
    const [searchParams] = useSearchParams();
    if (release.build) {
        return (
            <Tooltip>
                <TooltipTrigger asChild>
                    <Link
                        to={releaseBuildLink(searchParams, release.build.build_id)}
                        className="flex min-w-0 items-center gap-2 font-semibold hover:underline"
                    >
                        <ShieldCheck className="h-4 w-4 shrink-0 text-success" />
                        <span className="truncate">{release.tag}</span>
                    </Link>
                </TooltipTrigger>
                <TooltipContent>Open this release in Release Studio</TooltipContent>
            </Tooltip>
        );
    }
    return (
        <div className="flex min-w-0 items-center gap-2">
            <Tag className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="truncate font-semibold" title={release.tag}>{release.tag}</span>
            <Tooltip>
                <TooltipTrigger asChild>
                    <Badge variant="outline" tabIndex={0}>Git tag</Badge>
                </TooltipTrigger>
                <TooltipContent>Not published from Release Studio, or moved to another commit since</TooltipContent>
            </Tooltip>
        </div>
    );
}

function PublishedBuild({ build, forgeUrl, deleted }: { build: ReleaseBuild; forgeUrl: string; deleted: boolean }) {
    return (
        <div className="mt-2 space-y-1 text-xs text-muted-foreground">
            {build.approvals.map((approval) => (
                <p key={approval.slot} className="truncate" title={`${approval.actor}, ${formatDateTime(approval.approved_at)}`}>
                    {APPROVAL_LABELS[approval.slot] ?? approval.slot}: {approval.actor}
                </p>
            ))}
            {deleted ? (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <span className="block w-fit text-warning" tabIndex={0}>Release page deleted</span>
                    </TooltipTrigger>
                    <TooltipContent>
                        Someone deleted this release on GitHub or GitLab. Its files are still in Release Studio
                    </TooltipContent>
                </Tooltip>
            ) : forgeUrl && (
                <a href={forgeUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
                    <ExternalLink className="h-3 w-3" />
                    Release page
                </a>
            )}
        </div>
    );
}

function CopyHashButton({ release }: { release: Release }) {
    const [copied, setCopied] = useState(false);
    const copy = useCallback(async () => {
        try {
            await navigator.clipboard.writeText(release.full_hash);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch (error) {
            console.warn("Failed to copy release hash", error);
        }
    }, [release.full_hash]);
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <button
                    type="button"
                    className="flex items-center gap-1 rounded bg-muted px-2 py-1 font-mono text-xs hover:bg-muted-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => void copy()}
                    aria-label={`Copy full release commit hash ${release.full_hash}`}
                >
                    {copied ? <Check className="h-3 w-3 text-success" /> : release.commit_hash}
                </button>
            </TooltipTrigger>
            <TooltipContent>{copied ? "Copied" : "Click to copy full hash"}</TooltipContent>
        </Tooltip>
    );
}
