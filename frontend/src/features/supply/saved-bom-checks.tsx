import { Loader2 } from "lucide-react";

import { formatDateTime } from "@/lib/format-date";
import type { SavedBomCheck } from "@/types/supply.generated";
import { listBomChecks } from "./bom-checks-api";
import { LoadError } from "./load-error";
import { StatusDot } from "./status-dot";
import { formatPrice } from "./supply-format";
import { useLoaded } from "./use-loaded";

/** The BOM files that were checked and saved, the last checked first. */
export function SavedBomChecks({ onOpen }: { onOpen: (id: string) => void }) {
  const loaded = useLoaded("bom-checks", listBomChecks, "Could not load the saved checks", { refreshEvery: 5000, refreshWhile: (items) => items.some((item) => item.running) });
  if (loaded.status === "error") return <LoadError error={loaded.error} onRetry={loaded.retry} />;
  if (!loaded.data?.length) return null;
  return (
    <section aria-label="Saved checks" className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Saved checks ({loaded.data.length.toLocaleString()})</h3>
      <ul className="divide-y border text-sm">{loaded.data.map((item) => <SavedRow key={item.id} item={item} onOpen={onOpen} />)}</ul>
    </section>
  );
}

function SavedRow({ item, onOpen }: { item: SavedBomCheck; onOpen: (id: string) => void }) {
  const { rollup } = item;
  const facts = [
    `${item.line_count.toLocaleString()} ${item.line_count === 1 ? "part" : "parts"}`,
    `${item.build_quantity.toLocaleString()} ${item.build_quantity === 1 ? "board" : "boards"}`,
    rollup?.cost_build && rollup.currency ? formatPrice(rollup.cost_build, rollup.currency) : "",
    rollup?.short ? `${rollup.short.toLocaleString()} short` : "",
    rollup?.unchecked ? `${rollup.unchecked.toLocaleString()} unchecked` : "",
  ].filter(Boolean);
  return (
    <li>
      <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-muted/40" onClick={() => onOpen(item.id)}>
        <StatusDot status={rollup?.health_status ?? "unknown"} />
        <span className="font-medium">{item.name}</span>
        <span className="text-xs tabular-nums text-muted-foreground">{facts.join(" · ")}</span>
        <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          {item.running ? <><Loader2 className="h-3 w-3 animate-spin" aria-hidden />Checking</> : `${item.created_by_name}, ${formatDateTime(item.checked_at)}`}
        </span>
      </button>
    </li>
  );
}
