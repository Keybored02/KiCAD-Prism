import { useRef } from "react";
import { useSearchParams } from "react-router-dom";

import { ViewSwitch, ViewSwitchItem } from "@/components/ui/view-switch";

/** What the address says about the files: the selected one, the folder that the list starts from, and which to list. */
export const FILES_PARAMS = ["file", "folder", "root", "since", "deleted"];

/** Whether History shows the project's files beside the commits. */
export const showsFiles = (params: URLSearchParams) => params.get("show") === "files";

/** The address of the files, in the page the reader is on. */
export function projectFilesSearch(search: string): string {
    const params = new URLSearchParams(search);
    params.set("section", "history");
    params.set("show", "files");
    for (const name of FILES_PARAMS) params.delete(name);
    return `?${params}`;
}

/** The same page with the files that changed since a revision. */
export function changedSinceSearch(params: URLSearchParams, since: string): URLSearchParams {
    const next = new URLSearchParams(params);
    for (const name of FILES_PARAMS) if (name !== "root") next.delete(name);
    next.set("show", "files");
    next.set("since", since);
    return next;
}

/** The two views of History: every commit, or the files with the commits that changed them. */
export function HistoryViewSwitch({ onFilesSoon }: {
    /** The pointer or the focus is on Files: what it shows can be read already. */
    onFilesSoon: () => void;
}) {
    const [params, setParams] = useSearchParams();
    const files = showsFiles(params);
    // What was selected, for the way back.
    const left = useRef<[string, string][]>([]);
    const show = (next: "commits" | "files") => {
        if ((next === "files") === files) return;
        const changed = new URLSearchParams(params);
        if (next === "files") {
            changed.set("show", "files");
            if (!changed.has("file")) for (const [name, value] of left.current) changed.set(name, value);
        } else {
            left.current = [...params].filter(([name]) => FILES_PARAMS.includes(name));
            for (const name of ["show", ...FILES_PARAMS]) changed.delete(name);
        }
        setParams(changed);
    };
    return (
        <ViewSwitch label="History view">
            <ViewSwitchItem active={!files} onClick={() => show("commits")}>Commits</ViewSwitchItem>
            <ViewSwitchItem active={files} onClick={() => show("files")} onPointerEnter={onFilesSoon} onFocus={onFilesSoon}>
                Files
            </ViewSwitchItem>
        </ViewSwitch>
    );
}
