import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Heading } from "@/components/ui/heading";

interface WorkspaceSectionHeadingProps {
  icon: LucideIcon;
  title: string;
  /** How many items it holds, or their size. */
  count?: number | string;
  /** `h3` under the title of a section. */
  as?: "h2" | "h3";
  /** Controls that act on this section only, shown on the right. */
  children?: ReactNode;
}

/** The heading of a group on a page, such as Folders and Boards in the workspace or Releases and Commits in History. */
export function WorkspaceSectionHeading({ icon: Icon, title, count, as = "h2", children }: WorkspaceSectionHeadingProps) {
  return (
    <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 border-b pb-2">
      <Heading as={as} level="group" className="flex items-center gap-2">
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
        {title}
        {count !== undefined && <span className="text-xs font-normal tabular-nums text-muted-foreground">{count}</span>}
      </Heading>
      {children && <div className="flex flex-wrap items-center gap-1.5">{children}</div>}
    </div>
  );
}
