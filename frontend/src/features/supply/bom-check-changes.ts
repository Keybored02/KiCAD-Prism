import type { BomCheckChange } from "@/types/supply.generated";
import type { SupplyLifecycle, SupplyStatus } from "@/types/supply";
import { formatLeadTime, formatPrice, formatStock, LIFECYCLE_LABEL, STATUS_LABEL } from "./supply-format";

const FOUND: Record<string, string> = { found: "Found", not_found: "Not found", gone: "No longer listed", unchecked: "Unchecked" };

/** One difference from the reading before, "Status: OK → Critical". */
export function changeText(change: BomCheckChange): string {
  const { before, after } = change;
  switch (change.what) {
    case "found": return `${FOUND[before] ?? before} → ${FOUND[after] ?? after}`;
    case "status": return `Status: ${STATUS_LABEL[before as SupplyStatus]} → ${STATUS_LABEL[after as SupplyStatus]}`;
    case "lifecycle": return `Lifecycle: ${LIFECYCLE_LABEL[before as SupplyLifecycle]} → ${LIFECYCLE_LABEL[after as SupplyLifecycle]}`;
    case "short": return `Now short: ${formatStock(Number(before))} → ${formatStock(Number(after))}`;
    case "covered": return `Now covered: ${formatStock(Number(before))} → ${formatStock(Number(after))}`;
    case "price": return `Unit price: ${formatPrice(before, change.currency ?? "")} → ${formatPrice(after, change.currency ?? "")}`;
    case "lead_time": return `Lead time: ${formatLeadTime(Number(before))} → ${formatLeadTime(Number(after))}`;
  }
}
