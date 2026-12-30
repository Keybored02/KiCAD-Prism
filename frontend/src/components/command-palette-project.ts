import { useDeferredValue, useMemo, useState, useSyncExternalStore } from "react";
import { Cpu, GitCommitHorizontal, MessageSquare, Tag, Waypoints } from "lucide-react";

import { threadExcerpt } from "@/features/review/thread-excerpt";
import { MIN_QUERY_LENGTH, useTypedRead } from "@/hooks/use-typed-read";
import { fetchDesignJson, fetchJson } from "@/lib/api";
import type { PaletteCommand } from "@/lib/command-registry";
import { searchDesignEntities, type DesignSearchHit } from "@/lib/design-search";
import { getPaletteProject, subscribeToPaletteProject, type PaletteProject, type ProjectSearchAnswer } from "@/lib/palette-project";
import { useServerState } from "@/lib/server-state";
import type { PrismSemanticIndex } from "@/types/prism-selection";
import { fileTypeIcon } from "./file-type-icon";
import { opensUnderName } from "./history-file-open";
import { baseName, folderOf } from "./project-files/file-tree";

/** Rows for each kind. A longer list is what the search in Visualizers, History and Review are for. */
const KIND_LIMIT = 8;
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

const SHEET_FIELD = /^(sheetfile|sheetname|kicad_sheet_path_\w+)$/i;

/** Whether only the sheet of a component has the text. Every other part of the sheet has it too, and the sheet is among the files. */
function isOnlyItsSheet({ component }: DesignSearchHit, query: string): boolean {
  if (!component) return false;
  const text = query.toLowerCase();
  const has = (value: unknown) => String(value ?? "").toLowerCase().includes(text);
  const fields = Object.entries(component.fields ?? {});
  return fields.some(([name, value]) => SHEET_FIELD.test(name) && has(value))
    && !fields.some(([name, value]) => !SHEET_FIELD.test(name) && has(value))
    && ![component.reference, component.value, component.footprint].some(has);
}

/** The best hits of one kind, the exact name first. */
function best(hits: readonly DesignSearchHit[], kind: DesignSearchHit["kind"], query: string): DesignSearchHit[] {
  const ofKind = hits.filter((hit) => hit.kind === kind && !isOnlyItsSheet(hit, query));
  return [...ofKind.filter((hit) => isExact(hit, query)), ...ofKind.filter((hit) => !isExact(hit, query))].slice(0, KIND_LIMIT);
}

function shortDate(date: string): string {
  return new Date(date).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Whether the query is the file's name, its suffix whole, in part or left out. */
function isFileName(name: string, query: string): boolean {
  const text = query.toLowerCase();
  const file = name.toLowerCase();
  return file.startsWith(text) && (text.includes(".") || file[text.length] === "." || file === text);
}

/** The files, commits and comments the server found. */
function foundCommands(answer: ProjectSearchAnswer, project: PaletteProject, close: () => void): PaletteCommand[] {
  const then = (open: () => void) => () => {
    close();
    open();
  };
  return [
    ...answer.files.map((file): PaletteCommand => ({
      id: `project-file:${file.path}`,
      label: baseName(file.path),
      group: "Files",
      icon: fileTypeIcon(file.path).Icon,
      detail: file.earlier_name ? `was ${file.earlier_name}` : folderOf(file.path) || undefined,
      run: then(() => project.openFile(file, answer, "file")),
      alt: { label: "File history", run: then(() => project.openFile(file, answer, "history")) },
    })),
    ...answer.commits.map((commit): PaletteCommand => ({
      id: `project-commit:${commit.hash}`,
      label: commit.message,
      group: "Commits",
      icon: GitCommitHorizontal,
      detail: `${commit.hash.slice(0, 7)} · ${shortDate(commit.date)}`,
      run: then(() => project.openCommit(commit.hash, "history")),
      alt: opensUnderName(commit.earlier_project_file)
        ? { label: "Open in Visualizers", run: then(() => project.openCommit(commit.hash, "visualizers")) }
        : undefined,
    })),
    ...answer.comments.map((thread): PaletteCommand => ({
      id: `project-comment:${thread.id}`,
      label: threadExcerpt(thread),
      group: "Comments",
      icon: MessageSquare,
      detail: [thread.status === "RESOLVED" && "Resolved", thread.author, shortDate(thread.timestamp)].filter(Boolean).join(" · "),
      run: then(() => project.openThread(thread)),
    })),
  ];
}

export interface ProjectCommands {
  /** False outside a project page. */
  inProject: boolean;
  sections: PaletteCommand[];
  /** Offered only to a search: a long list of versions is no menu. */
  releases: PaletteCommand[];
  /** What has exactly the name in the query: a component, a net or a file. */
  exact: PaletteCommand[];
  /** The other components and nets the query finds, already ranked. */
  design: PaletteCommand[];
  /** The other files, the commits and the comments the query finds. */
  found: PaletteCommand[];
  /** The design data or the server's answer is being read. */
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
      detail: shortDate(release.date),
      keywords: "release tag version",
      run: show("history"),
      alt: { label: "Open in Visualizers", run: show("visualizers") },
    };
  }), [close, project, releases.data]);

  const typed = query.trim();
  const searchParams = new URLSearchParams({ q: typed, limit: String(KIND_LIMIT) });
  if (project?.commit) searchParams.set("commit", project.commit);
  if (project?.branch) searchParams.set("ref", project.branch);
  const answer = useTypedRead<ProjectSearchAnswer>(
    project && typed.length >= MIN_QUERY_LENGTH ? `${base}/search?${searchParams}` : null,
  );
  const fromServer = useMemo(() => {
    const commands = project && answer.data ? foundCommands(answer.data, project, close) : [];
    const isNamed = (command: PaletteCommand) => command.group === "Files" && isFileName(command.label, search);
    return { named: commands.filter(isNamed), found: commands.filter((command) => !isNamed(command)) };
  }, [answer.data, close, project, search]);

  const inDesign = useMemo(() => {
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
    exact: [...inDesign.exact, ...fromServer.named],
    design: inDesign.design,
    found: fromServer.found,
    searching: design.loading || answer.searching,
    preparing: design.loading && pendingKey === designKey,
  };
}
