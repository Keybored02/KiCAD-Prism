import type { ComponentType } from "react";

import type { DesignSearchHit } from "@/lib/design-search";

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
