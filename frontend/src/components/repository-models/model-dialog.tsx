import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { fetchApi, readApiError } from "@/lib/api";
import { isGlb, isStep } from "@/components/history-file-open";
import { modelToGlb } from "@/lib/model-files";
import { useServerState } from "@/lib/server-state";
import { ModelViewport } from "./model-viewport";

const MAX_BYTES = 64 * 1024 * 1024;

const holdsGlb = (bytes: Uint8Array) => new TextDecoder().decode(bytes.subarray(0, 4)) === "glTF";

async function read(url: string, init: RequestInit): Promise<Uint8Array<ArrayBuffer>> {
    const response = await fetchApi(url, init);
    if (!response.ok) throw new Error(await readApiError(response, "Could not open this model"));
    return new Uint8Array(await response.arrayBuffer());
}

/** The model as the viewer draws it. The server converts STEP files, the page the other formats. */
async function loadModel(name: string, url: string, signal: AbortSignal): Promise<Blob> {
    let bytes = await read(url, { signal });
    if (bytes.length > MAX_BYTES) throw new Error("3D previews are limited to 64 MiB. Download the file to open it.");
    if (!holdsGlb(bytes) && isStep(name)) {
        bytes = await read("/api/model-previews/step", { method: "POST", body: bytes, headers: { "Content-Type": "application/octet-stream" }, signal });
    }
    if (holdsGlb(bytes)) return new Blob([bytes], { type: "model/gltf-binary" });
    if (isGlb(name)) throw new Error("This GLB file is not a binary glTF model.");
    return modelToGlb(name, bytes);
}

interface ModelDialogProps {
    name: string;
    /** The file, or its GLB when the server has already converted it. */
    url: string;
    /** Where the file is, when the page does not say it. */
    place?: string;
    onDownload: () => void;
    onClose: () => void;
}

/** Shows a 3D model over the page it was opened from. */
export function ModelDialog({ name, url, place, onDownload, onClose }: ModelDialogProps) {
    const { data, loading, error } = useServerState(["model-file", url], (signal) => loadModel(name, url, signal), { retainMs: 0 });
    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent size="viewer" className="gap-0 p-0" {...(place ? {} : { "aria-describedby": undefined })}>
                <DialogHeader className="shrink-0 flex-row items-center justify-between gap-4 space-y-0 border-b py-3 pl-4 pr-12 text-left">
                    <div className="min-w-0">
                        <DialogTitle className="truncate">{name}</DialogTitle>
                        {place && <DialogDescription className="truncate font-mono text-xs">{place}</DialogDescription>}
                    </div>
                    <Button size="sm" variant="outline" onClick={onDownload}>
                        <Download />
                        Download
                    </Button>
                </DialogHeader>
                <div className="min-h-0 flex-1">
                    {loading && <LoadingState label="Preparing model" className="h-full" />}
                    {error && <LoadError error={error.message} className="m-4 w-auto" />}
                    {data && <ModelViewport blob={data} name={name} yUp={isGlb(name)} />}
                </div>
            </DialogContent>
        </Dialog>
    );
}
