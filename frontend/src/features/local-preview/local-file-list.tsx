import { useMemo } from "react";

import { formatBytes } from "@/lib/file-utils";
import type { LocalFile } from "./local-files";

/** More rows than this slow the page down, and nobody reads them. */
const MAX_ROWS = 2000;

/** Every file that was opened. Prism lists the ones that are not KiCad's and never shows them. */
export function LocalFileList({ files }: { files: readonly LocalFile[] }) {
    const sorted = useMemo(() => [...files].sort((a, b) => a.path.localeCompare(b.path)), [files]);
    return (
        <div className="themed-scrollbar h-full overflow-y-auto p-4">
            <table className="w-full text-left text-xs">
                <thead className="border-b text-muted-foreground">
                    <tr><th className="py-2 pr-4 font-medium">File</th><th className="py-2 text-right font-medium">Size</th></tr>
                </thead>
                <tbody className="divide-y">
                    {sorted.slice(0, MAX_ROWS).map((file) => (
                        <tr key={file.path}>
                            <td className="break-all py-1.5 pr-4">{file.path}</td>
                            <td className="whitespace-nowrap py-1.5 text-right tabular-nums text-muted-foreground">{formatBytes(file.size)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {files.length > MAX_ROWS && (
                <p className="pt-2 text-xs text-muted-foreground">{`${(files.length - MAX_ROWS).toLocaleString()} more files`}</p>
            )}
        </div>
    );
}
