import type { ReactNode } from "react";

import { Heading } from "@/components/ui/heading";

interface SectionProps {
    step: number;
    title: string;
    description?: string;
    trailing?: ReactNode;
}

export function SectionHeading({ step, title, description, trailing }: SectionProps) {
    return (
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <span
                className="mt-0.5 flex size-5 shrink-0 items-center justify-center bg-muted text-[10px] font-medium text-muted-foreground"
                aria-hidden="true"
            >
                {step}
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                    <Heading as="h4" level="group">{title}</Heading>
                    {trailing}
                </div>
                {description ? <p className="text-[11px] text-muted-foreground">{description}</p> : null}
            </div>
        </div>
    );
}

export function FormSection({ step, title, description, trailing, children }: SectionProps & { children: ReactNode }) {
    return (
        <section className="space-y-3">
            <SectionHeading step={step} title={title} description={description} trailing={trailing} />
            {children}
        </section>
    );
}
