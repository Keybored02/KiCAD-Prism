import { useState, type ReactNode } from "react";

import { startBrowserDownload } from "@/lib/browser-download";
import { isMarkdown } from "./history-file-open";
import { MarkdownDialog } from "./markdown-dialog";
import { TextFileDialog } from "./text-file-dialog";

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
    const name = path.slice(path.lastIndexOf("/") + 1);
    const url = fileUrl(path);
    return <TextFileDialog name={name} url={url} onDownload={() => startBrowserDownload(url, name)} onClose={onClose} />;
}
