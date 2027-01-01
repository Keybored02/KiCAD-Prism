import { Suspense, lazy, useState, type ReactNode } from "react";

import { startBrowserDownload } from "@/lib/browser-download";
import { isCircuit, isMarkdown, isModel, isSchematic } from "./history-file-open";
import { MarkdownDialog } from "./markdown-dialog";
import { TextFileDialog } from "./text-file-dialog";

const SchematicDialog = lazy(() =>
    import("./schematic-dialog").then((module) => ({ default: module.SchematicDialog }))
);

const CircuitDialog = lazy(() =>
    import("./circuit-dialog").then((module) => ({ default: module.CircuitDialog }))
);

const ModelDialog = lazy(() =>
    import("./repository-models/model-dialog").then((module) => ({ default: module.ModelDialog }))
);

interface FileDialogProps {
    /** The file, as `fileUrl` takes it. */
    path: string;
    /** The address of the file, and of the images and files it names. */
    fileUrl: (path: string) => string;
    /** Another renderer for Markdown, where a document may show less. */
    renderMarkdown?: (content: string) => ReactNode;
    onClose: () => void;
}

/** Shows a file `opensInDialog` names, over the page it was opened from. */
export function FileDialog({ path: opened, fileUrl, renderMarkdown, onClose }: FileDialogProps) {
    const [path, setPath] = useState(opened);
    if (isMarkdown(path)) {
        return <MarkdownDialog path={path} fileUrl={fileUrl} render={renderMarkdown} onOpen={setPath} onClose={onClose} />;
    }
    if (isSchematic(path)) {
        return (
            <Suspense fallback={null}>
                <SchematicDialog path={path} fileUrl={fileUrl} onClose={onClose} />
            </Suspense>
        );
    }
    const name = path.slice(path.lastIndexOf("/") + 1);
    const url = fileUrl(path);
    const download = () => startBrowserDownload(url, name);
    if (isModel(path)) {
        return (
            <Suspense fallback={null}>
                <ModelDialog name={name} url={url} onDownload={download} onClose={onClose} />
            </Suspense>
        );
    }
    const asText = <TextFileDialog name={name} url={url} onDownload={download} onClose={onClose} />;
    if (!isCircuit(path)) return asText;
    return (
        <Suspense fallback={null}>
            <CircuitDialog path={path} fileUrl={fileUrl} otherwise={asText} onClose={onClose} />
        </Suspense>
    );
}
