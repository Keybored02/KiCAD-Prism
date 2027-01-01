import type { ComponentProps, KeyboardEvent } from "react";

import { SEGMENT_GROUP, segmentItem } from "@/components/ui/studio-tabs";
import { cn } from "@/lib/utils";

/** Left and right move the focus between the options, Home and End go to the ends. Enter or Space picks. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
    const at = options.findIndex((option) => option === event.target);
    if (at < 0) return;
    const next = {
        ArrowLeft: (at - 1 + options.length) % options.length,
        ArrowRight: (at + 1) % options.length,
        Home: 0,
        End: options.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    // The viewers listen for arrow keys on the window.
    event.stopPropagation();
    options[next].focus();
}

/**
 * Two or more views of the same content, one shown at a time. It has the look
 * of the studio tabs: an outlined group whose active option is a neutral fill.
 * `accent` fills it with the primary colour instead: for a filter, which hides
 * part of a list, or where the choice has to stand out from similar controls
 * nearby. `fill` spreads the options over the whole width, for a side panel.
 */
export function ViewSwitch({ label, accent = false, fill = false, className, ...props }: { label: string; accent?: boolean; fill?: boolean } & Omit<ComponentProps<"div">, "aria-label" | "role">) {
    return (
        <div
            role="group"
            aria-label={label}
            data-accent={accent || undefined}
            className={cn(SEGMENT_GROUP, "group/switch shrink-0", fill && "flex [&>button]:min-w-0 [&>button]:flex-1", className)}
            onKeyDown={moveFocus}
            {...props}
        />
    );
}

/** One option of a ViewSwitch. An option that is only an icon needs an `aria-label`. */
export function ViewSwitchItem({ active, className, ...props }: { active: boolean } & Omit<ComponentProps<"button">, "aria-pressed" | "type">) {
    return (
        <button
            type="button"
            aria-pressed={active}
            className={cn(
                segmentItem(active),
                active && "group-data-[accent]/switch:bg-primary group-data-[accent]/switch:text-primary-foreground",
                "whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                "disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0",
                className,
            )}
            {...props}
        />
    );
}
