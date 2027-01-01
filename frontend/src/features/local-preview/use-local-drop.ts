import { useState, type DragEvent } from "react";

import { filesFromDrop } from "./local-files";
import { useLocalPreview } from "./local-preview-context";

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

/** Opens the files dropped on an element, when `enabled`. */
export function useLocalDrop(enabled: boolean, onDropped?: () => void) {
    const { open } = useLocalPreview();
    const [dragging, setDragging] = useState(false);
    return {
        dragging: enabled && dragging,
        handlers: {
            onDragOver: (event: DragEvent) => {
                if (!enabled || !hasFiles(event)) return;
                event.preventDefault();
                setDragging(true);
            },
            onDragLeave: (event: DragEvent) => {
                // Moving onto something inside the element is not leaving it.
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
            },
            onDrop: (event: DragEvent) => {
                setDragging(false);
                if (!enabled || !hasFiles(event)) return;
                event.preventDefault();
                open(filesFromDrop(event.dataTransfer));
                onDropped?.();
            },
        },
    };
}
