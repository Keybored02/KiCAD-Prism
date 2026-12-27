import { fetchDesignJson } from "@/lib/api";
import { useServerState } from "@/lib/server-state";

export interface SavedWith {
    /** Distinct KiCad versions, oldest first. */
    versions: string[];
    /** Committed file formats of the documents whose KiCad version is not known. */
    formats: number[];
}

export interface ProjectKicadVersions {
    pcb: SavedWith | null;
    schematic: SavedWith | null;
}

/** What saved the PCB and the schematic at a revision; `null` for one the project does not have. */
export function useKicadVersions(projectId: string, commit: string | null) {
    return useServerState(
        ["project", projectId, "kicad-versions", commit],
        async (signal) => {
            const query = commit ? `?commit=${encodeURIComponent(commit)}` : "";
            const { data } = await fetchDesignJson<ProjectKicadVersions>(
                `/api/projects/${projectId}/kicad-versions${query}`,
                { signal },
                { fallbackError: "Failed to load the KiCad version" },
            );
            return data;
        },
    );
}
