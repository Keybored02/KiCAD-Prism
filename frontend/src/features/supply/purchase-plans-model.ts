import type { PlanLineLeftOut, ProjectPurchasePlans, PurchasePlan } from "@/types/supply";
import { formatPrice } from "./supply-format";

export interface PlanRow {
  /** The server's name for the plan. */
  name: "current" | "cheapest" | "fewer_deliveries";
  label: string;
  /** What it saves on the current one: "Saves €17.00, 2 fewer deliveries". */
  saves: string;
  plan: PurchasePlan;
}

export const REASON: Record<PlanLineLeftOut["reason"], string> = {
  not_tracked: "Not tracked",
  no_price: "No price",
  no_stock: "Not enough stock",
  not_compared: "Distributor not compared",
};

/** What buying costs now, then the plans that cost less. */
export function planRows({ current, cheapest, fewer_deliveries: fewer, currency }: ProjectPurchasePlans): PlanRow[] {
  if (!current) return [];
  const saved = (plan: PurchasePlan) => `Saves ${formatPrice((Number(current.total) - Number(plan.total)).toFixed(2), currency, 2)}`;
  const rows: PlanRow[] = [{ name: "current", label: "Current", saves: "", plan: current }];
  if (cheapest) rows.push({ name: "cheapest", label: "Cheapest", saves: saved(cheapest), plan: cheapest });
  if (fewer) {
    const less = current.distributors.length - fewer.distributors.length;
    rows.push({ name: "fewer_deliveries", label: "Fewer deliveries", saves: `${saved(fewer)}, ${less} fewer ${less === 1 ? "delivery" : "deliveries"}`, plan: fewer });
  }
  return rows;
}
