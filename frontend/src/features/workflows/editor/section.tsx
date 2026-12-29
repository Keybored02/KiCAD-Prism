import type { ReactNode } from "react";

import { Heading } from "@/components/ui/heading";

/** A part of the editor's right column, with what adds to it beside the title. */
export function Section({ title, action, children }: { title: string; action?: ReactNode; children?: ReactNode }) {
    return (
        <section aria-label={title} className="grid gap-2">
            <div className="flex h-8 items-center justify-between gap-2">
                <Heading level="group">{title}</Heading>
                {action}
            </div>
            {children}
        </section>
    );
}
