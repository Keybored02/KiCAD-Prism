import { useMemo } from "react";
import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchApi, readApiError } from "@/lib/api";
import { useServerState } from "@/lib/server-state";
import { parseTable } from "@/lib/delimited-text";
import { decodeText } from "@/lib/text-file";
import { isTable } from "./history-file-open";

/** More lines than this would make the page slow. */
const MAX_LINES = 20_000;
const MAX_ROWS = 2_000;
const MAX_BYTES = 20 * 1024 * 1024;

function Shortened({ shown, total, unit }: { shown: number; total: number; unit: "lines" | "rows" }) {
    if (shown >= total) return null;
    return (
        <p className="text-sm text-muted-foreground">
            {`The first ${shown.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} ${unit}. Download the file to read the rest.`}
        </p>
    );
}

/** A CSV or TSV file. Its first row names the columns. */
function FileTable({ rows: [header, ...rows] }: { rows: string[][] }) {
    const columns = header.map((_name, index) => index);
    return (
        <>
            <Shortened shown={MAX_ROWS} total={rows.length} unit="rows" />
            <div className="themed-scrollbar min-h-0 overflow-auto rounded-md border" tabIndex={0} role="region" aria-label="File table">
                <table className="w-full border-separate border-spacing-0 text-xs">
                    <thead className="sticky top-0 bg-muted text-muted-foreground">
                        <tr>
                            {columns.map((column) => (
                                <th key={column} scope="col" className="whitespace-nowrap border-b px-3 py-2 text-left font-medium">{header[column]}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.slice(0, MAX_ROWS).map((cells, row) => (
                            // The rows of a file never move, and may be equal.
                            // react-doctor-disable-next-line react-doctor/no-array-index-as-key
                            <tr key={row} className="hover:bg-muted/60">
                                {columns.map((column) => (
                                    <td key={column} className="max-w-md whitespace-pre-wrap break-words border-b px-3 py-1.5 align-top">{cells[column]}</td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </>
    );
}

/** The text with a number beside each line. Long lines scroll sideways, as wrapping would hide where a line ends. */
function NumberedText({ text }: { text: string }) {
    const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
    const shown = Math.min(lines.length, MAX_LINES);
    return (
        <>
            <Shortened shown={shown} total={lines.length} unit="lines" />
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

function FileText({ name, text }: { name: string; text: string }) {
    const rows = useMemo(() => isTable(name) ? parseTable(text) : null, [name, text]);
    return rows ? <FileTable rows={rows} /> : <NumberedText text={text} />;
}

/** Shows a text file, or the table in it, read only, over the page it was opened from. */
export function TextFileDialog({ name, url, onDownload, onClose }: TextFileDialogProps) {
    const { data: text, error } = useServerState(["text-file", url], async (signal) => {
        const response = await fetchApi(url, { signal });
        if (!response.ok) throw new Error(await readApiError(response, "Failed to open the file"));
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength > MAX_BYTES) throw new Error("This file is too large to show. Download it to open it.");
        const decoded = decodeText(new Uint8Array(bytes));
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
                {text && <FileText name={name} text={text} />}
            </DialogContent>
        </Dialog>
    );
}
