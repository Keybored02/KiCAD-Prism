import { createContext, useContext } from "react";

import type { LocalFiles } from "./local-files";

/** What the preview shows. It lives in this page only: no storage, no address, no request holds it. */
export type LocalPreview =
    | { status: "empty" }
    | { status: "reading" }
    | { status: "failed"; message: string }
    /** `id` tells one opening from the next. */
    | { status: "ready"; id: number; opened: LocalFiles };

export interface LocalPreviewControls {
    preview: LocalPreview;
    /** Shows the files once they are listed, in place of the ones shown now. */
    open: (files: Promise<LocalFiles>) => void;
    /** Forgets the files. */
    close: () => void;
}

export const LocalPreviewContext = createContext<LocalPreviewControls | null>(null);

export function useLocalPreview(): LocalPreviewControls {
    const controls = useContext(LocalPreviewContext);
    if (!controls) throw new Error("useLocalPreview needs LocalPreviewProvider");
    return controls;
}
