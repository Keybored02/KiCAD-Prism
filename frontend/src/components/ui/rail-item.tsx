import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/** One stage or step of a rail at the left of a page, such as Release Studio's. */
export function RailItem({ active, className, ...props }: ComponentProps<"button"> & { active: boolean }) {
    return (
        <button
            type="button"
            aria-current={active ? "step" : undefined}
            className={cn(
                "flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm leading-snug focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                active ? "bg-muted font-medium" : "hover:bg-muted/40",
                className,
            )}
            {...props}
        />
    );
}
