import { CircleHelp } from "lucide-react";
import type { ReactNode } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** A question mark beside a choice whose names can't say what each one does. It opens on hover and on focus. */
export function HelpHint({ label, children }: { label: string; children: ReactNode }) {
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <button type="button" aria-label={label} className="inline-flex shrink-0 cursor-help rounded-full text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                    <CircleHelp aria-hidden className="size-4" />
                </button>
            </TooltipTrigger>
            <TooltipContent side="right" className="max-w-sm">{children}</TooltipContent>
        </Tooltip>
    );
}
