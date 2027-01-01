import type { LucideIcon } from "lucide-react";

import { ViewSwitchItem } from "@/components/ui/view-switch";

/** One view in the bar above a design, in a `ViewSwitch`. `shortcut` is the number key that opens it. */
export function ViewTab({ id, label, icon: Icon, shortcut, active, onSelect, onIntent }: {
    id: string;
    label: string;
    icon: LucideIcon;
    shortcut: number;
    active: boolean;
    onSelect: () => void;
    onIntent?: () => void;
}) {
    return (
        <ViewSwitchItem
            active={active}
            data-visualizer-tab={id}
            onClick={onSelect}
            onMouseEnter={onIntent}
            onFocus={onIntent}
            title={`${label} (${shortcut})`}
        >
            <Icon />
            {label}
        </ViewSwitchItem>
    );
}
