/** Which commit each output file comes from, and whether the design changed since. */
import { Link, useSearchParams } from "react-router-dom";

import type { OutputType } from "@/components/fabrication-viewer/sources";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { fetchJson } from "@/lib/api";
import type { TreeNode } from "@/lib/file-utils";
import { formatAge, formatDateTime } from "@/lib/format-date";
import { useServerState } from "@/lib/server-state";

export interface OutputCommit {
    hash: string;
    author: string;
    date: string;
    message: string;
}

export interface OutputOrigin {
    commit: OutputCommit;
    /** The newest change to the design that `commit` does not have. */
    outdatedBy: OutputCommit | null;
}

/** By the file's path in the listing. A file that is not committed is not here. */
export type OutputOrigins = ReadonlyMap<string, OutputOrigin>;

interface ProvenanceResponse {
    files: { path: string; commit: string | null; outdated_by: string | null }[];
    commits: OutputCommit[];
}

export const outputOriginsKey = (projectId: string) => ["project", projectId, "output-provenance"] as const;

/** Notes in an output folder are written by hand: a change to the design does not make them old. */
const isWritten = (path: string) => /\.(md|markdown)$/i.test(path);

/** Undefined until it is known, and when the project has no such folder. `commit` null reads Prism's checkout. */
export function useOutputOrigins(projectId: string, type: OutputType, commit: string | null): OutputOrigins | undefined {
    return useServerState([...outputOriginsKey(projectId), type, commit], async (signal) => {
        const query = new URLSearchParams({ type });
        if (commit) query.set("commit", commit);
        const { files, commits } = await fetchJson<ProvenanceResponse>(
            `/api/projects/${projectId}/output-provenance?${query}`,
            { signal },
            "Failed to load the commits of the output files",
        );
        const byHash = new Map(commits.map((entry) => [entry.hash, entry]));
        const origins = new Map<string, OutputOrigin>();
        for (const file of files) {
            const found = byHash.get(file.commit ?? "");
            if (!found) continue;
            const outdatedBy = isWritten(file.path) ? null : byHash.get(file.outdated_by ?? "") ?? null;
            origins.set(file.path, { commit: found, outdatedBy });
        }
        return origins;
    }).data;
}

export function countOutdated(origins: OutputOrigins | undefined): number {
    return [...origins?.values() ?? []].filter((origin) => origin.outdatedBy).length;
}

function outdatedInside(node: TreeNode, origins: OutputOrigins): number {
    return node.children.reduce(
        (count, child) => count + (child.isDir ? outdatedInside(child, origins) : Number(Boolean(origins.get(child.path)?.outdatedBy))),
        0,
    );
}

/** `, committed in abc1234, 3 days ago`. The commit opens the project as it was then. */
export function CommittedIn({ origin }: { origin: OutputOrigin | undefined }) {
    const [searchParams] = useSearchParams();
    if (!origin) return null;
    const { hash, author, date, message } = origin.commit;
    const next = new URLSearchParams(searchParams);
    next.set("commit", hash);
    return (
        <span title={`${message}\n${author}, ${formatDateTime(date)}`}>
            , committed in{" "}
            <Link to={`?${next}`} className="font-mono hover:text-foreground hover:underline">
                {hash.slice(0, 7)}
            </Link>
            , {formatAge(date)}
        </span>
    );
}

/** On a file: that the design changed since. On a folder: how many of its files that is true for. */
export function OutdatedBadge({ node, origins }: { node: TreeNode; origins: OutputOrigins | undefined }) {
    if (!origins) return null;
    if (node.isDir) {
        const count = outdatedInside(node, origins);
        return count > 0 ? <Badge variant="warning">{count} outdated</Badge> : null;
    }
    const change = origins.get(node.path)?.outdatedBy;
    if (!change) return null;
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <Badge variant="warning" tabIndex={0}>Outdated</Badge>
            </TooltipTrigger>
            <TooltipContent>
                The design changed in {change.hash.slice(0, 7)}, {formatDateTime(change.date)}: {change.message}
            </TooltipContent>
        </Tooltip>
    );
}
