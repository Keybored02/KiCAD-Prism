import { useDeferredValue, useMemo, useState, useSyncExternalStore } from "react";
import { Cpu, Tag, Waypoints } from "lucide-react";

import { fetchDesignJson, fetchJson } from "@/lib/api";
import type { PaletteCommand } from "@/lib/command-registry";
import { searchDesignEntities, type DesignSearchHit } from "@/lib/design-search";
import { getPaletteProject, subscribeToPaletteProject } from "@/lib/palette-project";
import { useServerState } from "@/lib/server-state";
import type { PrismSemanticIndex } from "@/types/prism-selection";

/** Rows for each of components and nets. A longer list is what the search in Visualizers is for. */
const DESIGN_LIMIT = 8;
/** How many are ranked, so that an exact name is found among the ones that only contain it. */
const DESIGN_RANKED = 50;
const RELEASE_LIMIT = 100;

interface Release {
  tag: string;
  full_hash: string;
  date: string;
}

function isExact(hit: DesignSearchHit, query: string): boolean {
  return hit.title.toLowerCase() === query.toLowerCase();
}

/** The best hits of one kind, the exact name first. */
function best(hits: readonly DesignSearchHit[], kind: DesignSearchHit["kind"], query: string): DesignSearchHit[] {
  const ofKind = hits.filter((hit) => hit.kind === kind);
  return [...ofKind.filter((hit) => isExact(hit, query)), ...ofKind.filter((hit) => !isExact(hit, query))].slice(0, DESIGN_LIMIT);
}

export interface ProjectCommands {
  /** False outside a project page. */
  inProject: boolean;
  sections: PaletteCommand[];
  /** Offered only to a search: a long list of versions is no menu. */
  releases: PaletteCommand[];
  /** A component or a net with exactly the name in the query. */
  exact: PaletteCommand[];
  /** The other components and nets the query finds, already ranked. */
  design: PaletteCommand[];
  /** The design data is being read. */
  searching: boolean;
  /** The design data of this commit does not exist yet: it is being built. */
  preparing: boolean;
}

/**
 * What the palette finds in the open project. Each part is read on its own, so sections and releases work while the
 * design data is not ready, or when the project has none.
 */
export function useProjectCommands(open: boolean, query: string, close: () => void): ProjectCommands {
  const published = useSyncExternalStore(subscribeToPaletteProject, getPaletteProject);
  const project = open ? published : null;
  const base = `/api/projects/${encodeURIComponent(project?.projectId ?? "")}`;
  const search = useDeferredValue(query.trim());

  const releases = useServerState(
    project ? ["project", project.projectId, "palette-releases", project.branch] : null,
    (signal) => {
      const params = new URLSearchParams({ limit: String(RELEASE_LIMIT), include_total: "false" });
      if (project?.branch) params.set("ref", project.branch);
      return fetchJson<{ releases: Release[] }>(`${base}/releases?${params}`, { signal });
    },
  );

  const designKey = project?.commit ? `${project.projectId}:${project.commit}` : null;
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const design = useServerState(
    project?.commit ? ["project", project.projectId, "palette-design", project.commit] : null,
    async (signal) => {
      const answer = await fetchDesignJson<PrismSemanticIndex>(
        `${base}/semantic-index/identity?commit=${encodeURIComponent(project?.commit ?? "")}`,
        { signal },
        { onPending: () => setPendingKey(designKey) },
      );
      return answer.data;
    },
  );

  const sections = useMemo<PaletteCommand[]>(() => (project?.sections ?? []).map((section) => ({
    id: `project-section:${section.id}`,
    label: section.label,
    group: "In this project",
    icon: section.icon,
    keywords: "section tab",
    run: () => {
      close();
      section.open();
    },
  })), [close, project]);

  const releaseCommands = useMemo<PaletteCommand[]>(() => (project ? releases.data?.releases ?? [] : []).map((release) => {
    const show = (section: "history" | "visualizers") => () => {
      close();
      project?.openCommit(release.full_hash, section);
    };
    return {
      id: `project-release:${release.tag}`,
      label: release.tag,
      group: "Releases",
      icon: Tag,
      detail: new Date(release.date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }),
      keywords: "release tag version",
      run: show("history"),
      alt: { label: "Open in Visualizers", run: show("visualizers") },
    };
  }), [close, project, releases.data]);

  const found = useMemo(() => {
    const hits = project ? searchDesignEntities(design.data ?? null, search, { limit: DESIGN_RANKED }) : [];
    const command = (hit: DesignSearchHit): PaletteCommand => ({
      id: `project-${hit.id}`,
      label: hit.title,
      group: hit.kind === "net" ? "Nets" : "Components",
      icon: hit.kind === "net" ? Waypoints : Cpu,
      // The footprint and the sheet would not fit; the value tells two components apart.
      detail: hit.component?.value || undefined,
      run: () => {
        close();
        project?.openInDesign(hit);
      },
    });
    const exact: PaletteCommand[] = [];
    const others: PaletteCommand[] = [];
    for (const hit of [...best(hits, "component", search), ...best(hits, "net", search)]) {
      (isExact(hit, search) ? exact : others).push(command(hit));
    }
    return { exact, design: others };
  }, [close, design.data, project, search]);

  return {
    inProject: published !== null,
    sections,
    releases: releaseCommands,
    ...found,
    searching: design.loading,
    preparing: design.loading && pendingKey === designKey,
  };
}
