import {
    Copy, Download, Eye, EyeOff, FolderInput, History, ListOrdered, MoreHorizontal, Pencil, RotateCcw, Share2, SlidersHorizontal, Trash2, type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type WorkflowAction = "edit" | "view" | "last-run" | "options" | "duplicate" | "copy" | "export" | "share" | "unshare" | "hide" | "show" | "reset" | "remove";

const USE: [WorkflowAction, string, LucideIcon][] = [
    ["edit", "Edit", Pencil],
    ["view", "View steps", ListOrdered],
    ["last-run", "Last run", History],
    ["options", "Options", SlidersHorizontal],
    ["duplicate", "Duplicate", Copy],
    ["copy", "Copy to a project", FolderInput],
    ["export", "Export", Download],
    ["share", "Share with all projects", Share2],
    ["unshare", "Stop sharing", Share2],
];
const PUT_AWAY: [WorkflowAction, string, LucideIcon][] = [
    ["show", "Show", Eye],
    ["hide", "Hide", EyeOff],
    ["reset", "Reset to default", RotateCcw],
    ["remove", "Remove", Trash2],
];

/** What can be done with a workflow besides running it. An action that isn't allowed isn't listed. */
export function WorkflowMenu({ name, allowed, onAction }: {
    name: string;
    allowed: Record<WorkflowAction, boolean>;
    onAction: (action: WorkflowAction) => void;
}) {
    const item = ([action, label, Icon]: [WorkflowAction, string, LucideIcon]) => allowed[action] && (
        <DropdownMenuItem key={action} onSelect={() => onAction(action)} variant={action === "remove" ? "destructive" : "default"}>
            <Icon />
            {label}
        </DropdownMenuItem>
    );
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${name}`} title="Actions">
                    <MoreHorizontal className="h-4 w-4" />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
                {USE.map(item)}
                {PUT_AWAY.some(([action]) => allowed[action]) && <DropdownMenuSeparator />}
                {PUT_AWAY.map(item)}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
