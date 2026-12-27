import { useEffect } from "react";
import { useNavigate } from "react-router-dom";

import { useCommittedRef } from "@/hooks/use-committed-ref";
import type { DesignSearchHit } from "@/lib/design-search";
import { registerPaletteProject, type PaletteProject } from "@/lib/palette-project";
import { readProjectViewerState } from "@/lib/project-viewer-state";
import { buildViewStateParams, type ViewState } from "@/lib/view-state-url";

/** What the next page keeps from this one: the branch, the revision and the assembly variant. */
const KEPT = ["branch", "commit", "variant"] as const;

/** The schematic, unless the board is the view in use or the only one that has it. */
function tabFor(hit: DesignSearchHit, openTab: string | undefined): "sch" | "pcb" {
    const item = hit.component ?? hit.net;
    if (openTab === "pcb" && item?.pcbRefs?.length) return "pcb";
    return item?.schematicRefs?.length || !item?.pcbRefs?.length ? "sch" : "pcb";
}

/** Offers this project's sections, design and releases in the command palette while its page is mounted. */
export function usePaletteProject<Section extends string>({ projectId, commit, branch, sections, active, search, onSection }: {
    projectId: string | undefined;
    commit: string | null;
    branch: string | null;
    sections: readonly (Omit<PaletteProject["sections"][number], "open"> & { id: Section })[];
    /** The section on screen. */
    active: Section;
    search: URLSearchParams;
    onSection: (section: Section) => void;
}) {
    const navigate = useNavigate();
    const latest = useCommittedRef({ active, search, onSection });

    useEffect(() => {
        if (!projectId) return;
        const go = (view: ViewState) => {
            const params = buildViewStateParams(view);
            for (const key of KEPT) {
                const value = latest.current.search.get(key);
                if (value && !params.has(key)) params.set(key, value);
            }
            navigate(`/project/${encodeURIComponent(projectId)}?${params}`);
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
                // A viewer kept behind another section may be on a tab the address does not name.
                viewer?.openTab(tab);
                go({ section: "visualizers", tab, sel: [hit.title] });
            },
        });
    }, [branch, commit, latest, navigate, projectId, sections]);
}
