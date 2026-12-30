import type { ReactNode } from "react";

/**
 * A bar floating over a canvas, centred in the part the side panels leave
 * visible rather than under them.
 */
export function CanvasBar({ edge, left, right, children }: {
    edge: "top" | "bottom";
    left: number;
    right: number;
    children: ReactNode;
}) {
    return (
        <div
            className={`pointer-events-none absolute z-20 flex justify-center px-2 ${edge === "top" ? "top-2" : "bottom-3"}`}
            style={{ left, right }}
        >
            {children}
        </div>
    );
}
