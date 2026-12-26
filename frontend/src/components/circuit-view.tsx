import { memo } from "react";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { Drawing, Role, Shape, TextShape } from "@/lib/circuit/drawing";
import { cn } from "@/lib/utils";
import { useBoardViewport } from "./design-comparison/fabrication-viewport";

const STROKE: Record<Role, string> = {
    wire: "stroke-success",
    bus: "stroke-primary",
    part: "stroke-foreground",
    pin: "stroke-muted-foreground",
    label: "stroke-primary",
    text: "stroke-foreground",
    note: "stroke-muted-foreground",
};
const FILL: Record<Role, string> = {
    wire: "fill-success",
    bus: "fill-primary",
    part: "fill-foreground",
    pin: "fill-muted-foreground",
    label: "fill-primary",
    text: "fill-foreground",
    note: "fill-muted-foreground",
};

/** From the top of a line to the foot of its letters, for a line one unit high. */
const FOOT = 0.8;

function CircuitText({ shape }: { shape: TextShape }) {
    const above = { top: 0, middle: shape.lines.length / 2, bottom: shape.lines.length }[shape.edge];
    return (
        <text
            transform={`translate(${shape.x} ${shape.y})${shape.upwards ? " rotate(-90)" : ""}`}
            fontSize={shape.size}
            textAnchor={shape.align}
            className={cn("whitespace-pre", FILL[shape.role])}
        >
            {shape.lines.map((line, index) => (
                // The lines of a drawn text never move, and may be equal.
                // react-doctor-disable-next-line react-doctor/no-array-index-as-key
                <tspan key={index} x={0} y={(FOOT - above + index) * shape.size}>{line}</tspan>
            ))}
        </text>
    );
}

/** Apart from the view, so moving it does not draw every shape again. */
const Shapes = memo(function Shapes({ shapes }: { shapes: Shape[] }) {
    return shapes.map((shape, index) => shape.kind === "text"
        // react-doctor-disable-next-line react-doctor/no-array-index-as-key
        ? <CircuitText key={index} shape={shape} />
        : (
            <path
                // react-doctor-disable-next-line react-doctor/no-array-index-as-key
                key={index}
                d={shape.d}
                vectorEffect="non-scaling-stroke"
                strokeWidth={shape.role === "bus" ? 3 : 1.25}
                strokeDasharray={shape.dashed ? "4 3" : undefined}
                strokeLinejoin="round"
                className={cn(STROKE[shape.role], shape.filled ? FILL[shape.role] : "fill-none")}
            />
        ));
});

const ZOOM_STEP = 1.4;

/** A circuit to move by dragging and zoom with the wheel. */
export function CircuitView({ drawing, name }: { drawing: Drawing; name: string }) {
    const { view, reset, zoomBy, handlers, panning } = useBoardViewport(drawing.box);
    const [width, height] = [drawing.box.width / view.scale, drawing.box.height / view.scale];
    return (
        <div className="relative min-h-0 flex-1 overflow-hidden rounded-md border">
            <div className={cn("absolute inset-0 touch-none select-none", panning ? "cursor-grabbing" : "cursor-grab")} {...handlers}>
                <svg
                    role="img"
                    aria-label={`Circuit ${name}`}
                    viewBox={`${view.cx - width / 2} ${view.cy - height / 2} ${width} ${height}`}
                    className="size-full"
                >
                    <Shapes shapes={drawing.shapes} />
                </svg>
            </div>
            <div role="group" aria-label="Zoom" className="absolute right-2 top-2 flex items-center gap-0.5 rounded-md border bg-background p-0.5">
                <Button variant="ghost" size="icon" className="size-6" aria-label="Zoom out" onClick={() => zoomBy(1 / ZOOM_STEP)}>
                    <ZoomOut className="size-3.5" />
                </Button>
                <Button variant="ghost" size="icon" className="size-6" aria-label="Zoom in" onClick={() => zoomBy(ZOOM_STEP)}>
                    <ZoomIn className="size-3.5" />
                </Button>
                <Button variant="ghost" size="icon" className="size-6" aria-label="Fit circuit" onClick={reset}>
                    <Maximize2 className="size-3.5" />
                </Button>
            </div>
        </div>
    );
}
