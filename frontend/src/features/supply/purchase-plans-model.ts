import type { PlanLineLeftOut, ProjectPurchasePlans, PurchasePlan } from "@/types/supply";

export interface PlanRow {
  /** The server's name for the plan: one of the three, or its number of distributors. */
  name: string;
  label: string;
  plan: PurchasePlan;
}

export const REASON: Record<PlanLineLeftOut["reason"], string> = {
  not_tracked: "Not tracked",
  no_price: "No price",
  no_stock: "Not enough stock at any distributor",
};

const buys = (plan: PurchasePlan) => plan.lines.map((line) => `${line.key}|${line.connector_id}|${line.sku}|${line.quantity}`).sort().join("\n");

/** The plans to compare. Two that buy the same share a row, with both names. */
export function planRows(plans: ProjectPurchasePlans): PlanRow[] {
  const named: Array<[string, string, PurchasePlan | null]> = [
    ["lowest_total", "Lowest total", plans.lowest_total],
    ["fewest", "Fewest distributors", plans.fewest],
    ["preferred", "Preferred distributors", plans.preferred],
    ...[...plans.fewer].reverse().map((plan): [string, string, PurchasePlan] => {
      const count = plan.distributors.length;
      return [String(count), `Only ${count} ${count === 1 ? "distributor" : "distributors"}`, plan];
    }),
  ];
  const rows = new Map<string, PlanRow>();
  for (const [name, label, plan] of named) {
    if (!plan) continue;
    const same = rows.get(buys(plan));
    if (same) same.label = `${same.label}, ${label.toLowerCase()}`;
    else rows.set(buys(plan), { name, label, plan });
  }
  return [...rows.values()];
}

/** How much more a plan costs than the lowest total. Null for one that buys fewer lines, whose total does not compare. */
export function costsMore(plan: PurchasePlan, lowest: PurchasePlan | null): number | null {
  if (!lowest || plan.missing.length > 0) return null;
  const more = Math.round((Number(plan.total) - Number(lowest.total)) * 100) / 100;
  return more > 0 ? more : null;
}
