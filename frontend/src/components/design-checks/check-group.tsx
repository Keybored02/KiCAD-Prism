import type { ComponentProps, ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

/** A row of a list that opens on the rows it holds. Open, it is the head of them, and with `sticky` stays in view above them. */
export function CheckGroup({ title, aside, sticky = false, children, ...props }: {
    title: ReactNode;
    /** At the end of the row: its counts. */
    aside?: ReactNode;
    sticky?: boolean;
} & Omit<ComponentProps<typeof Collapsible>, "title">) {
    return (
        <Collapsible className="border-b last:border-b-0" {...props}>
            <CollapsibleTrigger
                className={cn(
                    "group flex min-h-10 w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium transition-colors hover:bg-muted/30",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    "data-[state=open]:bg-muted data-[state=open]:hover:bg-muted", sticky && "data-[state=open]:sticky data-[state=open]:top-0 data-[state=open]:z-10",
                )}
            >
                <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" aria-hidden="true" />
                <span className="min-w-0 flex-1 break-words">{title}</span>
                {aside}
            </CollapsibleTrigger>
            <CollapsibleContent>{children}</CollapsibleContent>
        </Collapsible>
    );
}
