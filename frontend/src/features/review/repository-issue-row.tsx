import { ExternalLink } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { providerName } from "@/features/code-hosts/code-host-meta";
import { safeUrl } from "@/features/tracker-integration/safe-url";
import { formatDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";

import type { RepositoryIssue, RepositoryIssues } from "./use-repository-issues";

const hostName = (provider: string | null) => (provider ? providerName(provider) : "the repository");

/** An issue of the repository. The whole row opens it on its host: Prism only lists it. */
export function RepositoryIssueRow({ issue, provider, className }: {
    issue: RepositoryIssue;
    provider: string | null;
    className: string;
}) {
    const host = provider ? providerName(provider) : "Issue";
    const [label, ...more] = issue.labels;
    return (
        <li className={cn(className, "relative h-16 border-b transition-colors hover:bg-muted/30 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-inset has-[a:focus-visible]:ring-ring")}>
            <span className="min-w-0">
                <a
                    href={safeUrl(issue.url) ?? undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block w-full truncate text-sm font-medium after:absolute after:inset-0 focus-visible:outline-none"
                >
                    {issue.title}
                </a>
                <span className="block truncate text-xs text-muted-foreground">
                    {issue.author}
                    {issue.assignees.length > 0 && ` · Assigned to ${issue.assignees.join(", ")}`}
                </span>
            </span>
            <span className="truncate text-xs">Repository</span>
            <span className="flex min-w-0 items-center gap-1 text-xs text-primary">
                <span className="truncate">{host}{issue.number === null ? "" : ` #${issue.number}`}</span>
                <ExternalLink className="size-3 shrink-0" aria-hidden />
            </span>
            <span className="col-span-2 flex min-w-0 items-center gap-1.5" title={issue.labels.join(", ") || undefined}>
                {label && <Badge variant="secondary" className="min-w-0 shrink"><span className="truncate">{label}</span></Badge>}
                {more.length > 0 && <span className="shrink-0 text-xs text-muted-foreground">+{more.length}</span>}
            </span>
            <span className="truncate text-xs text-muted-foreground">{issue.createdAt ? formatDate(issue.createdAt) : ""}</span>
        </li>
    );
}

/** What keeps the listed issues from being all the open ones, if anything does. */
export function RepositoryIssuesNote({ listing }: { listing: RepositoryIssues }) {
    const host = hostName(listing.provider);
    const text = listing.error ? `Issues from ${host} not up to date`
        : !listing.readAt ? `Reading the issues from ${host}…`
            : listing.truncated ? `Only the newest ${listing.issues.length.toLocaleString()} issues from ${host}` : null;
    if (!text) return null;
    return (
        <span className={cn("min-w-0 truncate text-xs", listing.error ? "text-destructive" : "text-muted-foreground")} title={listing.error ?? undefined}>
            {text}
        </span>
    );
}
