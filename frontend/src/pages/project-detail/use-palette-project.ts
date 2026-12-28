import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import { projectFileUrl } from "@/components/documentation-links";
import { isWebPage, wayToOpen } from "@/components/history-file-open";
import { baseName, inRepository, projectFileContentUrl, type ProjectFilesPlace } from "@/components/project-files/file-tree";
import { threadParams } from "@/features/review/review-url";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { startBrowserDownload } from "@/lib/browser-download";
import type { DesignSearchHit } from "@/lib/design-search";
import { registerPaletteProject, type FoundFile, type FoundIn, type PaletteProject } from "@/lib/palette-project";
import { readProjectViewerState } from "@/lib/project-viewer-state";
import { applyViewState } from "@/lib/view-state-apply";
import { buildViewStateParams, type ViewState } from "@/lib/view-state-url";

/** What the next page keeps from this one: the branch, the revision and the assembly variant. */
const KEPT = ["branch", "commit", "variant"] as const;

/** The schematic, unless the board is the view in use or the only one that has it. */
function tabFor(hit: DesignSearchHit, openTab: string | undefined): "sch" | "pcb" {
    const item = hit.component ?? hit.net;
    if (openTab === "pcb" && item?.pcbRefs?.length) return "pcb";
    return item?.schematicRefs?.length || !item?.pcbRefs?.length ? "sch" : "pcb";
}

export interface PaletteProjectOptions<Section extends string> {
    projectId: string | undefined;
    commit: string | null;
    branch: string | null;
    sections: readonly (Omit<PaletteProject["sections"][number], "open"> & { id: Section })[];
    /** The section on screen. */
    active: Section;
    search: URLSearchParams;
    onSection: (section: Section) => void;
}

/** A document of the project, and the listing it is in. */
interface Reading extends ProjectFilesPlace {
    path: string;
}

/** Offers what is in this project in the command palette while its page is mounted, and says which document to show. */
export function usePaletteProject<Section extends string>(
    { projectId, commit, branch, sections, active, search, onSection }: PaletteProjectOptions<Section>,
) {
    const navigate = useNavigate();
    const latest = useCommittedRef({ active, search, onSection });
    const [reading, setReading] = useState<Reading | null>(null);

    useEffect(() => {
        if (!projectId) return;
        const kept = () => {
            const params = new URLSearchParams();
            for (const key of KEPT) {
                const value = latest.current.search.get(key);
                if (value) params.set(key, value);
            }
            return params;
        };
        const show = (params: URLSearchParams) => navigate(`/project/${encodeURIComponent(projectId)}?${params}`);
        const go = (view: ViewState) => {
            const params = kept();
            for (const [key, value] of buildViewStateParams(view)) params.set(key, value);
            show(params);
        };
        // A viewer kept behind another section may be on a tab the address does not name.
        const openTab = (tab: "sch" | "pcb") => readProjectViewerState()?.openTab(tab);

        const openFile = (file: FoundFile, { folder, resolved_commit, project_file }: FoundIn, place: "file" | "history") => {
            const path = inRepository(folder, file.path);
            const listing = { folder, project_folder: folder, resolved_commit };
            if (place === "history" || !file.available) {
                show(new URLSearchParams([...kept(), ["section", "history"], ["show", "files"], ["file", path]]));
                return;
            }
            const way = wayToOpen(path, project_file ?? undefined, file.outside_design);
            const url = projectFileContentUrl(projectId, listing, file.path);
            if (way.action === "visualizer") {
                openTab(way.tab);
                go({ section: "visualizers", tab: way.tab, page: way.page });
                // The address may be the one on screen already, with another sheet shown since.
                const viewer = latest.current.active === "visualizers" ? readProjectViewerState() : null;
                if (viewer && way.page) void applyViewState(viewer.sch, { page: way.page });
            } else if (way.action === "dialog") {
                setReading({ ...listing, path: file.path });
            } else if (way.action === "browser") {
                // The files of a report load from the address of the project's files.
                window.open(isWebPage(path) ? projectFileUrl(projectId, file.path, resolved_commit) : url, "_blank", "noopener");
            } else {
                startBrowserDownload(url, baseName(path));
            }
        };

        return registerPaletteProject({
            projectId,
            commit,
            branch,
            sections: sections.map(({ id, label, icon }) => ({ id, label, icon, open: () => latest.current.onSection(id) })),
            openCommit: (hash, section) => go({ section, commit: hash }),
            openInDesign: (hit) => {
                const viewer = readProjectViewerState();
                if (viewer && latest.current.active === "visualizers") {
                    viewer.pick(hit);
                    return;
                }
                const tab = tabFor(hit, viewer?.tab);
                openTab(tab);
                go({ section: "visualizers", tab, sel: [hit.title] });
            },
            openFile,
            openThread: (thread) => {
                if (thread.scope !== "comparison") openTab(thread.context === "PCB" ? "pcb" : "sch");
                show(threadParams(kept(), thread));
            },
        });
    }, [branch, commit, latest, navigate, projectId, sections]);

    return { reading, stopReading: useCallback(() => setReading(null), []) };
}
