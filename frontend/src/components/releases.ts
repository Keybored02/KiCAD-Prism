/** A project's releases: its Git tags, and the Release Studio builds that some were published from. */
import { fetchJson } from "@/lib/api";
import { useServerState } from "@/lib/server-state";

export interface ReleaseBuild {
    build_id: string;
    published_by: string;
    published_at: string;
    /** Its page on GitHub or GitLab, as recorded when it was published. */
    forge_url: string;
    approvals: { slot: string; actor: string; approved_at: string }[];
}

export interface Release {
    tag: string;
    commit_hash: string;
    full_hash: string;
    date: string;
    message: string;
    /** Null for a tag that was not published from Release Studio, or that has moved since. */
    build?: ReleaseBuild | null;
}

interface ForgeRelease {
    tag: string;
    state: "present" | "deleted" | "unknown";
    url: string;
}

/** What GitHub or GitLab has now of the published releases, by tag. Undefined until it answers. */
export function useForgeReleases(projectId: string, published: boolean): ReadonlyMap<string, ForgeRelease> | undefined {
    return useServerState(
        published ? ["project", projectId, "forge-releases"] : null,
        async (signal) => {
            const { releases } = await fetchJson<{ releases: ForgeRelease[] }>(
                `/api/projects/${projectId}/releases/forge`,
                { signal },
                "Failed to check the releases on GitHub or GitLab",
            );
            return new Map(releases.map((release) => [release.tag, release]));
        },
    ).data;
}

/** The current page's address with the files of a build open in Release Studio. */
export function releaseBuildLink(current: URLSearchParams, buildId: string): string {
    const next = new URLSearchParams(current);
    next.set("section", "release-studio");
    next.set("build", buildId);
    next.set("stage", "outputs");
    return `?${next}`;
}
