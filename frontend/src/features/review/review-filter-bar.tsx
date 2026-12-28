import { Suspense, lazy, useState } from "react";
import { Download, FilterX, Link2, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SEGMENT_GROUP, segmentItem } from "@/components/ui/studio-tabs";
import { providerName } from "@/features/code-hosts/code-host-meta";
import { cn } from "@/lib/utils";
import { COMMENT_CLASSES, COMMENT_SEVERITIES, commentClassLabel, commentSeverityLabel } from "@/types/comments";

import type { ReviewRun } from "./review-run-context";
import { clearedReviewFilters, isNarrowed, reviewReportUrl, type ReviewFilters, type ReviewStatus } from "./review-url";
import type { RepositoryIssues } from "./use-repository-issues";

const TrackerSettingsDialog = lazy(() =>
    import("@/features/tracker-integration/tracker-settings-dialog")
        .then((module) => ({ default: module.TrackerSettingsDialog }))
);

const ANY = "any";
const STATUSES: readonly { value: ReviewStatus; label: string }[] = [
    { value: "all", label: "All" }, { value: "open", label: "Open" }, { value: "resolved", label: "Resolved" },
];
const SCOPES = [{ value: "canvas", label: "Visualizers" }, { value: "comparison", label: "Comparisons" }] as const;
const CLASSES = COMMENT_CLASSES.map((value) => ({ value, label: commentClassLabel(value) }));
const ISSUES = [
    { value: "linked", label: "With an issue" }, { value: "none", label: "Without an issue" }, { value: "failed", label: "Not synced" },
] as const;
/** Worst first, the order they are looked for. */
const SEVERITIES = [...COMMENT_SEVERITIES].reverse().map((value) => ({ value, label: commentSeverityLabel(value) }));

function FilterSelect<T extends string>({ name, anyLabel, value, options, onChange }: {
    name: string;
    anyLabel: string;
    value: T | null;
    options: readonly { value: T; label: string }[];
    onChange: (value: T | null) => void;
}) {
    return (
        <Select
            value={value ?? ANY}
            onValueChange={(next) => onChange(options.find((option) => option.value === next)?.value ?? null)}
        >
            <SelectTrigger size="sm" className="max-w-48" aria-label={name}>
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value={ANY}>{anyLabel}</SelectItem>
                {options.map((option) => (
                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}

/** Where this project's threads are published as issues, and which ones. */
function IssueSettings({ projectId, isAdmin, onClose }: { projectId: string; isAdmin: boolean; onClose: () => void }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <Button size="sm" variant="outline" className="ml-auto" onClick={() => setOpen(true)}>
                <Link2 /> Issue settings
            </Button>
            {open && (
                <Suspense fallback={null}>
                    <TrackerSettingsDialog
                        projectId={projectId}
                        isAdmin={isAdmin}
                        open
                        onOpenChange={(next) => {
                            setOpen(next);
                            if (!next) onClose();
                        }}
                    />
                </Suspense>
            )}
        </>
    );
}

/** The listed threads as Markdown with their snips, also the ones not loaded yet. */
function DownloadThreads({ projectId, run }: { projectId: string; run: ReviewRun }) {
    const label = "Download these threads";
    return run.total && run.filters.source !== "host" ? (
        <Button asChild size="icon-sm" variant="outline">
            <a href={reviewReportUrl(projectId, run.filters)} download aria-label={label} title={`${label}, as Markdown with their snips`}>
                <Download />
            </a>
        </Button>
    ) : (
        <Button size="icon-sm" variant="outline" aria-label={label} title="No threads to download" disabled>
            <Download />
        </Button>
    );
}

export function ReviewFilterBar({ projectId, isAdmin, run, listing, onRefresh }: {
    projectId: string;
    isAdmin: boolean;
    run: ReviewRun;
    /** The repository's issues, when the project shows them. */
    listing: RepositoryIssues | null;
    onRefresh: () => void;
}) {
    const { filters, authors } = run;
    const change = (part: Partial<ReviewFilters>) => run.setFilters({ ...filters, ...part });
    const authorOptions = authors.map((author) => ({ value: author.key, label: `${author.name} (${author.count})` }));
    // The chosen author stays in the menu when the other filters leave them without threads.
    if (filters.author && !run.loading && !authors.some((author) => author.key === filters.author)) {
        authorOptions.push({ value: filters.author, label: "Chosen author (0)" });
    }
    return (
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-card px-3 py-2">
            <div role="group" aria-label="Status" className={SEGMENT_GROUP}>
                {STATUSES.map(({ value, label }) => (
                    <button
                        key={value}
                        type="button"
                        aria-pressed={filters.status === value}
                        className={cn(
                            segmentItem(filters.status === value),
                            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            filters.status === value && "bg-primary text-primary-foreground",
                        )}
                        onClick={() => change({ status: value })}
                    >
                        {label}
                    </button>
                ))}
            </div>
            {(listing || filters.source) && (
                <FilterSelect
                    name="Source"
                    anyLabel="Any source"
                    value={filters.source}
                    options={[
                        { value: "prism", label: "From Prism" },
                        { value: "host", label: `From ${listing?.provider ? providerName(listing.provider) : "the repository"}` },
                    ]}
                    onChange={(source) => change({ source })}
                />
            )}
            <FilterSelect name="Where" anyLabel="Anywhere" value={filters.scope} options={SCOPES} onChange={(scope) => change({ scope })} />
            <FilterSelect name="Class" anyLabel="Any class" value={filters.commentClass} options={CLASSES} onChange={(commentClass) => change({ commentClass })} />
            <FilterSelect name="Severity" anyLabel="Any severity" value={filters.severity} options={SEVERITIES} onChange={(severity) => change({ severity })} />
            <FilterSelect name="Author" anyLabel="Any author" value={filters.author} options={authorOptions} onChange={(author) => change({ author })} />
            {(run.issues || filters.issue) && (
                <FilterSelect name="Issue" anyLabel="With or without issue" value={filters.issue} options={ISSUES} onChange={(issue) => change({ issue })} />
            )}
            {isNarrowed(filters) && (
                <Button size="icon-sm" variant="ghost" title="Clear filters" aria-label="Clear filters" onClick={() => run.setFilters(clearedReviewFilters(filters))}>
                    <FilterX />
                </Button>
            )}
            <IssueSettings projectId={projectId} isAdmin={isAdmin} onClose={onRefresh} />
            <DownloadThreads projectId={projectId} run={run} />
            <Button size="icon-sm" variant="outline" aria-label="Refresh the review" title="Refresh" disabled={run.loading} onClick={onRefresh}>
                <RefreshCw />
            </Button>
        </header>
    );
}
