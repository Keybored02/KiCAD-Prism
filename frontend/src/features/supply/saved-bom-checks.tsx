import { Loader2 } from "lucide-react";

import type { SavedBomCheck } from "@/types/supply.generated";
import { listBomChecks } from "./bom-checks-api";
import { SectionTitle } from "./collapsible-section";
import { LoadError } from "./load-error";
import { standingFacts, StatusChips } from "./project-row-summary";
import { formatAgo } from "./supply-format";
import { useLoaded } from "./use-loaded";

/** The BOM files that were checked and saved, the last checked first. */
export function SavedBomChecks({ onOpen }: { onOpen: (id: string) => void }) {
  const loaded = useLoaded("bom-checks", listBomChecks, "Could not load the saved checks", { refreshEvery: 5000, refreshWhile: (items) => items.some((item) => item.running) });
  if (loaded.status === "error") return <LoadError error={loaded.error} onRetry={loaded.retry} />;
  if (!loaded.data?.length) return null;
  return (
    <section aria-label="Saved checks" className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Saved checks ({loaded.data.length.toLocaleString()})</h3>
      {loaded.data.map((item) => <SavedRow key={item.id} item={item} onOpen={onOpen} />)}
    </section>
  );
}

/** A check as Supply > Projects shows a project; it opens on its own page. */
function SavedRow({ item, onOpen }: { item: SavedBomCheck; onOpen: (id: string) => void }) {
  const { rollup } = item;
  const facts = [
    `${item.build_quantity.toLocaleString()} ${item.build_quantity === 1 ? "board" : "boards"}`,
    ...standingFacts(rollup ? { ...rollup, boards: rollup.can_build } : null),
    item.running ? "" : `checked ${formatAgo(item.checked_at)} by ${item.created_by_name}`,
  ].filter(Boolean);
  return (
    <button type="button" className="flex w-full items-start border bg-muted px-3 py-2 text-left hover:bg-muted/50" onClick={() => onOpen(item.id)}>
      <SectionTitle
        title={item.name}
        count={item.line_count}
        chips={<StatusChips group={{ statuses: item.statuses, count: item.line_count }} />}
        summary={(
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {facts.join(" · ")}
            {item.running ? <><Loader2 className="h-3 w-3 animate-spin" aria-hidden />Checking</> : null}
          </span>
        )}
      />
    </button>
  );
}
