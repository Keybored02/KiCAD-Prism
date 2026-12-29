import { useState } from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * The footer of a paged list: the shown range and first/previous/next/last
 * buttons. A list the server does not count passes `hasMore` in place of
 * `pages` and `total`. With `jump`, a page number field (type it, press Enter),
 * for lists long enough that stepping to page 173 one click at a time is not a
 * workflow.
 */
export function LibraryPager({
  label,
  page,
  pages,
  first,
  last,
  total,
  hasMore = false,
  disabled = false,
  jump = false,
  className,
  onPage,
}: {
  label: string;
  page: number;
  pages?: number;
  first: number;
  last: number;
  total?: number;
  hasMore?: boolean;
  disabled?: boolean;
  jump?: boolean;
  className?: string;
  onPage: (page: number) => void;
}) {
  const [typed, setTyped] = useState("");
  const lastPage = pages ?? (hasMore ? page + 1 : page);
  const step = (target: number) => onPage(Math.min(lastPage, Math.max(1, target)));
  return (
    <div className={cn("flex shrink-0 flex-wrap items-center justify-between gap-2 border-t bg-muted/20 px-3 py-1.5", className)}>
      <span className="text-xs tabular-nums text-muted-foreground" aria-live="polite">
        {first.toLocaleString()}–{last.toLocaleString()}{total !== undefined && ` of ${total.toLocaleString()}`}
      </span>
      <nav className="flex items-center gap-1" aria-label={label}>
        <Button size="icon-sm" variant="ghost" aria-label="First page" title="First page" disabled={disabled || page <= 1} onClick={() => step(1)}><ChevronsLeft className="h-3.5 w-3.5" /></Button>
        <Button size="icon-sm" variant="ghost" aria-label="Previous page" title="Previous page" disabled={disabled || page <= 1} onClick={() => step(page - 1)}><ChevronLeft className="h-3.5 w-3.5" /></Button>
        {jump ? (
          <form
            className="flex items-center gap-1 px-1"
            onSubmit={(event) => {
              event.preventDefault();
              const requested = Number(typed);
              if (!typed || !Number.isFinite(requested)) return;
              step(Math.trunc(requested));
              setTyped("");
            }}
          >
            <Input
              className="h-7 w-14 text-center text-xs"
              inputMode="numeric"
              disabled={disabled || lastPage <= 1}
              value={typed}
              placeholder={String(page)}
              onChange={(event) => setTyped(event.target.value.replace(/[^0-9]/g, ""))}
              aria-label={`Go to page, ${lastPage} pages available`}
            />
            <span className="text-xs tabular-nums text-muted-foreground">/ {lastPage.toLocaleString()}</span>
          </form>
        ) : (
          <span className="px-1 text-xs tabular-nums text-muted-foreground">{page.toLocaleString()}{pages !== undefined && ` / ${pages.toLocaleString()}`}</span>
        )}
        <Button size="icon-sm" variant="ghost" aria-label="Next page" title="Next page" disabled={disabled || page >= lastPage} onClick={() => step(page + 1)}><ChevronRight className="h-3.5 w-3.5" /></Button>
        {pages !== undefined && (
          <Button size="icon-sm" variant="ghost" aria-label="Last page" title="Last page" disabled={disabled || page >= pages} onClick={() => step(pages)}><ChevronsRight className="h-3.5 w-3.5" /></Button>
        )}
      </nav>
    </div>
  );
}
