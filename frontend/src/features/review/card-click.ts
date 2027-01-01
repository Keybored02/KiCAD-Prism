import type { MouseEvent } from "react";

const CONTROLS = "a, button, input, textarea, [role=button], [role=menu], [role=dialog], [role=alertdialog], [contenteditable=true]";

/** A click on the card of a thread itself: not on a link, a button or an editor in it, and not the end of a text selection. */
export function isCardClick(event: MouseEvent<HTMLElement>): boolean {
    if (event.defaultPrevented || (event.target as Element).closest(CONTROLS)) return false;
    return !window.getSelection()?.toString();
}
