import { formatDateTime } from "./format-date";

interface ProjectTimestamps {
    last_modified: string;
    last_synced_at?: string | null;
}

/**
 * "Last updated" for a project: when Prism last synced its repository, or its
 * registration time for projects that have never been synced.
 */
export function projectLastUpdated(project: ProjectTimestamps): string {
    return formatDateTime(project.last_synced_at || project.last_modified);
}
