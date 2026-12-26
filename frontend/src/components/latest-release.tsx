import { Link, useSearchParams } from "react-router-dom";

import { releaseBuildLink, type Release } from "@/components/releases";
import { fetchJson } from "@/lib/api";
import { formatAge, formatDateTime } from "@/lib/format-date";
import { useServerState } from "@/lib/server-state";

/** The newest release published from Prism, up to the revision on screen. Nothing when there is none. */
export function LatestRelease({ projectId, commit }: { projectId: string; commit: string | null }) {
    const [searchParams] = useSearchParams();
    const { data: release } = useServerState(
        ["project", projectId, "latest-release", commit],
        async (signal) => {
            // Tags made by hand are in the same list. The server reads all of it anyway.
            const query = new URLSearchParams({ limit: "200", include_total: "false" });
            if (commit) query.set("ref", commit);
            const { releases } = await fetchJson<{ releases: Release[] }>(
                `/api/projects/${projectId}/releases?${query}`,
                { signal },
                "Failed to load the latest release",
            );
            return releases.find((candidate) => candidate.build) ?? null;
        },
    );
    if (!release?.build) return null;
    return (
        <span title={formatDateTime(release.build.published_at)}>
            Latest release:{" "}
            <Link to={releaseBuildLink(searchParams, release.build.build_id)} className="text-foreground hover:underline">
                {release.tag}
            </Link>
            , {formatAge(release.build.published_at)}
        </span>
    );
}
