import { useId, type ReactNode } from "react";

import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export interface ControlProps {
    id: string;
    "aria-invalid": true | undefined;
    "aria-describedby": string | undefined;
}

/** A label, its control, and what is wrong with the value. `aside` goes beside the label. */
export function Field({ label, error, aside, className, children }: {
    label: string;
    error?: string;
    aside?: ReactNode;
    className?: string;
    children: (control: ControlProps) => ReactNode;
}) {
    const id = useId();
    const errorId = `${id}-error`;
    return (
        <div className={cn("grid content-start gap-2", className)}>
            <div className="flex min-h-4 items-center justify-between gap-2">
                <Label htmlFor={id}>{label}</Label>
                {aside}
            </div>
            {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": error ? errorId : undefined })}
            <FieldError id={errorId} message={error} />
        </div>
    );
}

export function FieldError({ id, message }: { id?: string; message?: string }) {
    return message ? <p id={id} role="alert" className="text-xs text-destructive">{message}</p> : null;
}
