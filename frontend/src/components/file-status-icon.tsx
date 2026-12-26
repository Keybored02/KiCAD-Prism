import { Minus, Plus, RefreshCw } from "lucide-react";

import { cn } from "@/lib/utils";

export type FileStatus = "added" | "removed" | "modified" | "renamed";

const LOOKS = {
    added: { Icon: Plus, color: "text-success", text: "Added" },
    removed: { Icon: Minus, color: "text-destructive", text: "Deleted" },
    modified: { Icon: RefreshCw, color: "text-warning", text: "Modified" },
    renamed: { Icon: RefreshCw, color: "text-primary", text: "Renamed" },
};

/** What happened to a file. */
export function FileStatusIcon({ status }: { status: FileStatus }) {
    const { Icon, color, text } = LOOKS[status];
    return (
        <span className={cn("flex shrink-0 items-center", color)} title={text}>
            <Icon className="size-3" aria-hidden="true" />
            <span className="sr-only">{text}</span>
        </span>
    );
}
