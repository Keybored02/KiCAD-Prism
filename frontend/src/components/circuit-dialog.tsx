import type { ReactNode } from "react";

import { readCircuit } from "@/lib/circuit/read-circuit";
import { useServerState } from "@/lib/server-state";
import { CircuitView } from "./circuit-view";
import { DrawingDialog } from "./drawing-dialog";

interface CircuitDialogProps {
    /** The circuit, as `fileUrl` takes it. */
    path: string;
    /** The address of the circuit, and of its symbols. */
    fileUrl: (path: string) => string;
    /** Shown instead of a file that no reader knows. */
    otherwise: ReactNode;
    onClose: () => void;
}

/** Draws a circuit of another program than KiCad over the page it was opened from. */
export function CircuitDialog({ path, fileUrl, otherwise, onClose }: CircuitDialogProps) {
    const url = fileUrl(path);
    const { data: drawing, error } = useServerState(
        ["circuit-file", url], (signal) => readCircuit(path, fileUrl, signal), { retainMs: 0 },
    );
    if (drawing === null) return otherwise;

    const name = path.slice(path.lastIndexOf("/") + 1);
    return (
        <DrawingDialog name={name} url={url} onClose={onClose}>
            {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
            {!drawing && !error && <p className="text-sm text-muted-foreground">Loading circuit...</p>}
            {drawing && drawing.missing.length > 0 && (
                <p className="text-sm text-muted-foreground">{`Symbols not in the repository, shown as boxes: ${drawing.missing.join(", ")}`}</p>
            )}
            {drawing && (drawing.shapes.length > 0
                ? <CircuitView drawing={drawing} name={name} />
                : <p className="text-sm text-muted-foreground">This circuit is empty.</p>)}
        </DrawingDialog>
    );
}
