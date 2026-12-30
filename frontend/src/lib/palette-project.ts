import type { ComponentType } from "react";

import type { DesignSearchHit } from "@/lib/design-search";
import type { Comment } from "@/types/comments";

export interface FoundFile {
  /** From the project's folder. */
  path: string;
  /** The name that matched, when the file had it before. */
  earlier_name: string | null;
  /** Whether the server can read it. */
  available: boolean;
  outside_design: boolean;
}

export interface FoundCommit {
  hash: string;
  author: string;
  date: string;
  message: string;
  /** The project file's name in this commit, when it was another. */
  earlier_project_file: string | null;
}

export type FoundThread = Pick<
  Comment,
  "id" | "author" | "timestamp" | "content" | "contentFormat" | "status" | "scope" | "context" | "baseCommit" | "compareCommit" | "comparisonDomain"
>;

/** Where the files of an answer are. */
export interface FoundIn {
  resolved_commit: string;
  /** The project's folder in the repository. */
  folder: string;
  /** The project file, from the top of the repository. */
  project_file: string | null;
}

/** The answer of the project's search. */
export interface ProjectSearchAnswer extends FoundIn {
  files: FoundFile[];
  commits: FoundCommit[];
  comments: FoundThread[];
}

/** The project on screen, for what the palette offers inside it. */
export interface PaletteProject {
  projectId: string;
  /** The commit its design opens at, or null until it is known. */
  commit: string | null;
  /** The branch its history lists. */
  branch: string | null;
  sections: readonly { id: string; label: string; icon: ComponentType<{ className?: string }>; open: () => void }[];
  /** Selects a component or a net in Visualizers. */
  openInDesign: (hit: DesignSearchHit) => void;
  openCommit: (commit: string, section: "history" | "visualizers") => void;
  /** Shows the file itself, or the commits that changed it. */
  openFile: (file: FoundFile, found: FoundIn, place: "file" | "history") => void;
  /** Opens a review thread where it was written. */
  openThread: (thread: FoundThread) => void;
}

/**
 * The palette lives at the app root and the project in its page. The page publishes itself here while it is mounted, like
 * a screen does with its commands, and the palette reads the rest only once it is open.
 */
let current: PaletteProject | null = null;
const subscribers = new Set<() => void>();

function publish(next: PaletteProject | null) {
  current = next;
  subscribers.forEach((notify) => notify());
}

export function registerPaletteProject(project: PaletteProject): () => void {
  publish(project);
  return () => {
    if (current === project) publish(null);
  };
}

export function getPaletteProject(): PaletteProject | null {
  return current;
}

export function subscribeToPaletteProject(listener: () => void): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}
