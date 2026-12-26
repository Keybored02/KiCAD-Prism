import { useRef } from "react";
import { useSearchParams } from "react-router-dom";

import { ViewSwitch, ViewSwitchItem } from "@/components/ui/view-switch";

/** Whether History shows the project's files beside the commits. */
export const showsFiles = (params: URLSearchParams) => params.get("show") === "files";

/** The address of the files, in the page the reader is on. */
export function projectFilesSearch(search: string): string {
    const params = new URLSearchParams(search);
    params.set("section", "history");
    params.set("show", "files");
    params.delete("file");
    params.delete("folder");
    return `?${params}`;
}

/** The two views of History: every commit, or the files with the commits that changed them. */
export function HistoryViewSwitch({ onFilesSoon }: {
    /** The pointer or the focus is on Files: what it shows can be read already. */
    onFilesSoon: () => void;
}) {
    const [params, setParams] = useSearchParams();
    const files = showsFiles(params);
    // The file or folder that was selected, for the way back.
    const left = useRef<[string, string] | null>(null);
    const show = (next: "commits" | "files") => {
        if ((next === "files") === files) return;
        const changed = new URLSearchParams(params);
        if (next === "files") {
            changed.set("show", "files");
            if (left.current && !changed.has("file")) changed.set(...left.current);
        } else {
            left.current = [...params].find(([name]) => name === "file" || name === "folder") ?? null;
            for (const name of ["show", "file", "folder"]) changed.delete(name);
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
