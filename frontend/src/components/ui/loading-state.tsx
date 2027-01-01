import { Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

/** A spinner; `label` is for assistive technology only. */
export function LoadingState({ label, className }: { label: string; className?: string }) {
  return (
    <div className={cn("flex min-h-48 items-center justify-center text-muted-foreground", className)} role="status" aria-label={label}>
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
    </div>
  );
}
