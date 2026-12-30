import type { ReactNode } from "react";
import { Box, CircuitBoard, Cpu, FileText, Layers3, ListChecks, MessageSquare, MessageSquarePlus, MousePointerClick, PackageCheck, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ViewSwitch } from "@/components/ui/view-switch";

import { FileHistoryButton } from "./file-history";
import { ViewTab } from "./view-tab";
import { VIEWER_TABS, type ViewerRightRailTab, type VisualizerTab } from "./viewer-modes";
import type { CheckKind } from "./design-checks/check-data";

/** In VIEWER_TABS order, which is also the 1–6 shortcut order. */
const TAB_LABELS: Record<VisualizerTab, { label: string; icon: LucideIcon }> = {
    sch: { label: "Schematic", icon: Cpu },
    pcb: { label: "PCB", icon: CircuitBoard },
    "3d": { label: "3D", icon: Box },
    bom: { label: "BOM", icon: FileText },
    stackup: { label: "Stackup", icon: Layers3 },
    assembly: { label: "Assembly Assistant", icon: PackageCheck },
};

const RAIL_LABELS: Record<ViewerRightRailTab, { label: string; icon: LucideIcon }> = {
    selection: { label: "Selection", icon: MousePointerClick },
    checks: { label: "Checks", icon: ListChecks },
    comments: { label: "Comments", icon: MessageSquare },
};

/**
 * What comes before the tabs (`leading`), the view tabs, then on the right whatever the visualizer adds (`trailing`),
 * the history of the file on screen, commenting mode (when it applies) and what the rail on the right shows.
 */
export function VisualizerToolbar({
    activeTab,
    onTab,
    onTabIntent,
    leading,
    trailing,
    shownFile,
    commentMode,
    onToggleCommentMode,
    rail,
    checks,
    onToggleRail,
    commentCount,
}: {
    activeTab: VisualizerTab;
    onTab: (tab: VisualizerTab) => void;
    onTabIntent?: (tab: VisualizerTab) => void;
    leading?: ReactNode;
    trailing?: ReactNode;
    /** The sheet or board on screen, from the top of the repository; null in the other views. */
    shownFile?: string | null;
    /** Null when commenting mode does not apply to this tab or this user. */
    commentMode: boolean | null;
    onToggleCommentMode: () => void;
    /** What the rail shows; a click on it closes the rail. */
    rail: ViewerRightRailTab | null;
    onToggleRail: (tab: ViewerRightRailTab) => void;
    /** The checks of this tab, null when it has none. */
    checks: CheckKind | null;
    commentCount: number;
}) {
    return (
        <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b bg-muted/20 px-1.5 py-1">
            {leading}
            <ViewSwitch label="View">
                {VIEWER_TABS.map((tab, index) => {
                    const { label, icon } = TAB_LABELS[tab];
                    return (
                        <ViewTab
                            key={tab}
                            id={tab}
                            label={label}
                            icon={icon}
                            shortcut={index + 1}
                            active={activeTab === tab}
                            onSelect={() => onTab(tab)}
                            onIntent={() => onTabIntent?.(tab)}
                        />
                    );
                })}
            </ViewSwitch>
            <div className="flex-1" />
            {trailing}
            {shownFile ? <FileHistoryButton path={shownFile} /> : null}
            {commentMode !== null ? (
                <Button
                    variant={commentMode ? "default" : "ghost"}
                    size="icon-sm"
                    className={commentMode ? "bg-warning text-warning-foreground hover:bg-warning/90" : undefined}
                    aria-pressed={commentMode}
                    aria-label="Commenting mode"
                    title="Commenting mode (C)"
                    onClick={onToggleCommentMode}
                >
                    <MessageSquarePlus />
                </Button>
            ) : null}
            {(Object.keys(RAIL_LABELS) as ViewerRightRailTab[]).map((tab) => {
                if (tab === "checks" && !checks) return null;
                const { label, icon: Icon } = RAIL_LABELS[tab];
                return (
                    <Button
                        key={tab}
                        variant={rail === tab ? "secondary" : "ghost"}
                        size="sm"
                        onClick={() => onToggleRail(tab)}
                        className="text-xs"
                        aria-pressed={rail === tab}
                        title={tab === "checks" ? checks?.toUpperCase() : undefined}
                    >
                        <Icon />
                        {label}
                        {tab === "comments" && commentCount > 0 ? (
                            <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground">
                                {commentCount}
                            </span>
                        ) : null}
                    </Button>
                );
            })}
        </div>
    );
}
