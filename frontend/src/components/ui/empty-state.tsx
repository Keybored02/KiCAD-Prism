import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** A view or list with nothing in it. `children` is the button that does the next step, if there is one. */
export function EmptyState({ icon: Icon, title, className, children }: {
  icon: LucideIcon;
  title: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn("flex min-h-24 flex-col items-center justify-center gap-3 p-4 text-center text-sm text-muted-foreground", className)}>
      <p className="flex items-center gap-2">
        <Icon className="size-4 shrink-0" aria-hidden />
        {title}
      </p>
      {children}
    </div>
  );
}
