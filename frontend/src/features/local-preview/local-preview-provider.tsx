import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";

import type { LocalFiles } from "./local-files";
import { LocalPreviewContext, type LocalPreview } from "./local-preview-context";

/** Holds the opened files between the workspace, where they can be dropped, and the preview. Signing out drops them. */
export function LocalPreviewProvider({ children }: { children: ReactNode }) {
    const [preview, setPreview] = useState<LocalPreview>({ status: "empty" });
    const latest = useRef(0);
    const open = useCallback((files: Promise<LocalFiles>) => {
        const id = ++latest.current;
        const show = (next: LocalPreview) => { if (latest.current === id) setPreview(next); };
        setPreview({ status: "reading" });
        files.then(
            (opened) => show({ status: "ready", id, opened }),
            (cause) => show({ status: "failed", message: cause instanceof Error && cause.message ? cause.message : "These files could not be read." }),
        );
    }, []);
    const close = useCallback(() => {
        latest.current += 1;
        setPreview({ status: "empty" });
    }, []);
    const controls = useMemo(() => ({ preview, open, close }), [close, open, preview]);
    return <LocalPreviewContext.Provider value={controls}>{children}</LocalPreviewContext.Provider>;
}
