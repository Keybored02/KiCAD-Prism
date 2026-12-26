import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SEGMENT_GROUP } from "@/components/ui/studio-tabs";
import { ViewSwitch, ViewSwitchItem } from "@/components/ui/view-switch";

import type { ViewSide } from "./viewer-state";

export type ViewerView = "board" | "drill" | "placement";

/** Compare's zoom step, so the two feel the same under the wheel and the buttons. */
export const ZOOM_STEP = 1.4;

export function ViewerToolbar({
    title,
    subtitle,
    view,
    onView,
    drillCount,
    placementLabel,
    side,
    onSide,
    hasParts,
    showParts,
    onToggleParts,
    onZoom,
    onFit,
}: {
    title: string;
    subtitle: string;
    view: ViewerView;
    onView: (view: ViewerView) => void;
    drillCount: number;
    /** The Placement button's text; undefined when the package has no position file. */
    placementLabel?: string;
    side: ViewSide;
    onSide: (side: ViewSide) => void;
    hasParts: boolean;
    showParts: boolean;
    onToggleParts: () => void;
    onZoom: (factor: number) => void;
    onFit: () => void;
}) {
    return (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
            <div className="min-w-0">
                <p className="truncate text-sm font-medium">{title}</p>
                <p className="truncate text-[11px] text-muted-foreground">{subtitle}</p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
                {view === "board" && (
                    <>
                        <div role="group" aria-label="Zoom" className={SEGMENT_GROUP}>
                            <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6"
                                onClick={() => onZoom(1 / ZOOM_STEP)}
                                aria-label="Zoom out"
                            >
                                <ZoomOut className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6"
                                onClick={() => onZoom(ZOOM_STEP)}
                                aria-label="Zoom in"
                            >
                                <ZoomIn className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6"
                                onClick={onFit}
                                aria-label="Fit board"
                            >
                                <Maximize2 className="h-3.5 w-3.5" />
                            </Button>
                        </div>
                        <ViewSwitch label="Board side">
                            <ViewSwitchItem active={side === "top"} onClick={() => onSide("top")}>Top</ViewSwitchItem>
                            <ViewSwitchItem active={side === "bottom"} onClick={() => onSide("bottom")}>Bottom</ViewSwitchItem>
                        </ViewSwitch>
                        {hasParts && (
                            <Button variant={showParts ? "secondary" : "ghost"} size="sm" className="text-xs" aria-pressed={showParts} onClick={onToggleParts}>
                                Parts
                            </Button>
                        )}
                    </>
                )}
                <ViewSwitch label="Fabrication views">
                    <ViewSwitchItem active={view === "board"} onClick={() => onView("board")}>Board</ViewSwitchItem>
                    <ViewSwitchItem active={view === "drill"} onClick={() => onView("drill")}>
                        Drill ({drillCount})
                    </ViewSwitchItem>
                    {placementLabel !== undefined && (
                        <ViewSwitchItem active={view === "placement"} onClick={() => onView("placement")}>
                            {placementLabel}
                        </ViewSwitchItem>
                    )}
                </ViewSwitch>
            </div>
        </div>
    );
}
