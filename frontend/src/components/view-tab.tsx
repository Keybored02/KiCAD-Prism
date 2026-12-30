import type { LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

/** One view in the bar above a design. `shortcut` is the number key that opens it. */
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
        <Button
            variant={active ? "secondary" : "ghost"}
            size="sm"
            data-visualizer-tab={id}
            onClick={onSelect}
            onMouseEnter={onIntent}
            onFocus={onIntent}
            title={`${label} (${shortcut})`}
            className="text-xs"
        >
            <Icon />
            {label}
        </Button>
    );
}
