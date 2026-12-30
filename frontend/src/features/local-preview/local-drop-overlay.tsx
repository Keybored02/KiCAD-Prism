import { Upload } from "lucide-react";

/** Shown over the workspace while files are dragged on it. */
export function LocalDropOverlay() {
    return (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-background/80 p-6">
            <div className="flex flex-col items-center gap-2 border border-dashed border-primary bg-background px-10 py-8 text-center">
                <Upload className="h-8 w-8 text-muted-foreground" />
                <p className="text-sm font-medium">Drop to preview without importing</p>
                <p className="text-xs text-muted-foreground">The files stay in this browser</p>
            </div>
        </div>
    );
}
