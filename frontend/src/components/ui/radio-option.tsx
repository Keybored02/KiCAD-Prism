import { useId, type ReactNode } from "react";

import { Label } from "@/components/ui/label";
import { RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";

/** One choice of a `RadioGroup` with a line that explains it, and its own fields below when it has any. */
export function RadioOption({ value, selected, disabled = false, label, description, children }: {
    value: string;
    selected: boolean;
    disabled?: boolean;
    label: string;
    description: ReactNode;
    children?: ReactNode;
}) {
    const id = useId();
    return (
        <div className={cn("px-3 py-2.5 ring-1 ring-foreground/10 transition-colors", selected && "bg-primary/5 ring-primary/40", disabled && "opacity-60")}>
            <div className="flex items-start gap-2.5">
                <RadioGroupItem id={id} value={value} disabled={disabled} aria-label={label} className="mt-0.5" />
                <Label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 font-normal">
                    <span className="text-sm font-medium">{label}</span>
                    <span className="text-[11px] text-muted-foreground">{description}</span>
                </Label>
            </div>
            {children ? <div className="pl-6">{children}</div> : null}
        </div>
    );
}
