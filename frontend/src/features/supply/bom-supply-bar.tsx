import { CheckOnceButton } from "./check-once-button";
import type { BomSupply } from "./use-bom-supply";
import { Button } from "@/components/ui/button";

/** Lines with a manufacturer and a number that nobody reads: a check once would give them figures. */
function unreadLines({ lookup, lines }: BomSupply) {
  if (!lookup) return [];
  return lines.filter((line) => {
    const result = lookup.lines[line.key];
    return Boolean(line.manufacturer && line.mpn && result && (result.state === "unknown" || (result.state === "tracked" && result.stock == null)));
  });
}

/** A one-off check of the lines nobody reads; nothing when there are none. */
export function CheckUnread({ supply }: { supply: BomSupply }) {
  const unread = unreadLines(supply);
  return unread.length > 0 ? <CheckOnceButton projectId={supply.projectId} lines={unread} onFinished={supply.refresh} /> : null;
}

/** What the BOM's supply says while it reads or when it cannot, and a one-off check of the lines nobody reads. Tracking is on the project's Supply page. */
export function BomSupplyBar({ supply }: { supply: BomSupply }) {
  const { status } = supply;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b bg-card/40 px-2 py-1.5 text-xs">
      {status === "loading" ? <span className="text-muted-foreground">Reading supply data…</span> : null}
      {status === "error" ? (
        <span role="alert" className="flex items-center gap-2 text-destructive">
          {supply.error}
          <Button type="button" size="xs" variant="outline" onClick={supply.retry}>Retry</Button>
        </span>
      ) : null}
      {supply.truncated ? <span className="text-warning">First 2,000 parts only</span> : null}
      <span className="ml-auto"><CheckUnread supply={supply} /></span>
    </div>
  );
}
