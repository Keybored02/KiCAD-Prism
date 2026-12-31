import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/** The buttons of a Supply view, on the page's title row. `slot` is that place, null until it is drawn; without one they stay here. */
export function HeaderActions({ slot, children }: { slot: HTMLElement | null | undefined; children: ReactNode }) {
  if (slot === undefined) return <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{children}</div>;
  return slot ? createPortal(children, slot) : null;
}
