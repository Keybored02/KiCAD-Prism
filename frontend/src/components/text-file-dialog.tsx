import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchApi, readApiError } from "@/lib/api";
import { useServerState } from "@/lib/server-state";
import { decodeText } from "@/lib/text-file";

/** More lines than this would make the page slow. */
const MAX_LINES = 20_000;

/** The text with a number beside each line. Long lines scroll sideways, as wrapping would hide where a line ends. */
function NumberedText({ text }: { text: string }) {
    const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
    const shown = Math.min(lines.length, MAX_LINES);
    return (
        <>
            {shown < lines.length && (
                <p className="text-sm text-muted-foreground">
                    {`The first ${shown.toLocaleString("en-US")} of ${lines.length.toLocaleString("en-US")} lines. Download the file to read the rest.`}
                </p>
            )}
            <div className="themed-scrollbar flex min-h-0 overflow-auto rounded-md border bg-muted/30 py-2 font-mono text-xs leading-5" tabIndex={0} role="region" aria-label="File text">
                <pre aria-hidden="true" className="sticky left-0 select-none border-r bg-background px-3 text-right text-muted-foreground">
                    {Array.from({ length: shown }, (_, index) => index + 1).join("\n")}
                </pre>
                <pre className="px-3">{lines.slice(0, shown).join("\n")}</pre>
            </div>
        </>
    );
}

interface TextFileDialogProps {
    name: string;
    url: string;
    onDownload: () => void;
    onClose: () => void;
}

/** Shows the text of a file, read only, over the page it was opened from. */
export function TextFileDialog({ name, url, onDownload, onClose }: TextFileDialogProps) {
    const { data: text, error } = useServerState(["text-file", url], async (signal) => {
        const response = await fetchApi(url, { signal });
        if (!response.ok) throw new Error(await readApiError(response, "Failed to open the file"));
        const decoded = decodeText(new Uint8Array(await response.arrayBuffer()));
        if (decoded === null) throw new Error("This file is not text. Download it to open it.");
        return decoded;
    }, { retainMs: 0 });

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="flex max-h-[85vh] max-w-4xl flex-col" aria-describedby={undefined}>
                <DialogHeader className="flex-row items-center justify-between gap-4 space-y-0 pr-8 text-left">
                    <DialogTitle className="min-w-0 truncate">{name}</DialogTitle>
                    <Button size="sm" variant="outline" onClick={onDownload}>
                        <Download />
                        Download
                    </Button>
                </DialogHeader>
                {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
                {text === undefined && !error && <p className="text-sm text-muted-foreground">Loading file...</p>}
                {text === "" && <p className="text-sm text-muted-foreground">This file is empty.</p>}
                {text && <NumberedText text={text} />}
            </DialogContent>
        </Dialog>
    );
}
