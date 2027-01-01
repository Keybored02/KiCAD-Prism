import type { MarketBehaviour } from "@/types/supply";

/** What the history says about how distributors move together. Empty when there is not enough yet. */
export function behaviourLines(found: MarketBehaviour | undefined): string[] {
  if (!found) return [];
  const lines: string[] = [];
  for (const [name, days] of Object.entries(found.repricing)) lines.push(`${name} changes price every ${days} days or so`);
  const lead = found.leadership;
  if (lead) {
    lines.push(`${Math.round(lead.followed_share * 100)}% of ${lead.changes} price changes followed within 2 weeks`);
    if (lead.leader) lines.push(`${lead.leader} usually moves first`);
  }
  for (const [name, fx] of Object.entries(found.exchange)) {
    if (Math.abs(fx.exchange_percent) >= 1) {
      lines.push(`${name}: ${fx.in_base_percent > 0 ? "+" : ""}${fx.in_base_percent}% since ${fx.from}, ${fx.exchange_percent > 0 ? "+" : ""}${fx.exchange_percent}% from the ${fx.currency} rate`);
    }
  }
  if (found.restock_order) lines.push(`${found.restock_order.first} usually restocks first (${found.restock_order.rounds} restocks)`);
  const arrivals = found.arrivals;
  if (arrivals && arrivals.on_time_share !== null) {
    lines.push(`${Math.round(arrivals.on_time_share * 100)}% of arrivals within a week of the announced date${arrivals.median_delay_days ? `, typically ${arrivals.median_delay_days} days late` : ""}`);
  }
  return lines;
}
