import type { SupplyInsight } from "@/types/supply";
import { formatLeadTime } from "./supply-format";

const CONFIDENCE_LABEL: Record<SupplyInsight["confidence"], string> = {
  none: "No confidence yet",
  low: "Low confidence",
  medium: "Medium confidence",
  high: "High confidence",
};

export function confidenceLabel(insight: SupplyInsight): string {
  return CONFIDENCE_LABEL[insight.confidence];
}

function inDays(days: number): string {
  return days === 1 ? "1 day" : `${days.toLocaleString()} days`;
}

/** What the readings are based on, so a projection can be judged. */
export function insightBasis(insight: SupplyInsight): string {
  const { points, span_days: span, points_in_run: run } = insight.inputs;
  const days = span === 1 ? "1 day" : `${span} days`;
  return `${points} readings over ${days}, ${run} since the last restock`;
}

/** The lines that go with a projection. Empty when there is nothing honest to say. */
export function insightLines(insight: SupplyInsight): string[] {
  if (insight.confidence === "none") return [];
  const lines: string[] = [];
  if (insight.trend === "falling" && insight.decrease_per_day !== null) {
    const rate = Math.round(insight.decrease_per_day).toLocaleString();
    lines.push(`−${rate} a day`);
    if (insight.beyond_year) lines.push("Lasts over a year");
    else if (insight.days_to_zero !== null) lines.push(`Runs out in ${inDays(insight.days_to_zero)}`);
    if (insight.pace === "accelerating" && insight.recent_decrease_per_day) {
      const recent = Math.round(insight.recent_decrease_per_day).toLocaleString();
      const to = insight.days_to_zero_recent ? `, runs out in ${inDays(insight.days_to_zero_recent)}` : "";
      lines.push(`Recently −${recent} a day${to}`);
    } else if (insight.pace === "slowing") {
      lines.push("Falling more slowly lately");
    }
    if (insight.days_to_threshold !== null) lines.push(`Reaches your threshold in ${inDays(insight.days_to_threshold)}`);
  } else if (insight.trend === "rising") {
    lines.push("Rising");
  } else if (insight.trend === "steady") {
    lines.push("Steady");
  } else {
    lines.push("Not enough readings since the last restock");
  }
  if (insight.restocks > 0) {
    const times = insight.restocks === 1 ? "once" : `${insight.restocks} times`;
    let restock = `Restocked ${times}`;
    if (insight.restock_interval_days !== null) restock += `, every ${insight.restock_interval_days} days or so`;
    const next = insight.restock_expected_in_days;
    if (next !== null) restock += next >= 0 ? `, next in ${inDays(next)}` : `, next is ${inDays(Math.abs(next))} late`;
    lines.push(restock);
  }
  return [...lines, ...behaviourLines(insight)];
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** How the stock has behaved over the whole history. */
function behaviourLines(insight: SupplyInsight): string[] {
  const lines: string[] = [];
  if (insight.lead_gap_days) lines.push(`Runs out ${inDays(insight.lead_gap_days)} before a new order arrives`);
  if (insight.zero_share) {
    const wait = insight.restock_latency_days ? `, for ${inDays(insight.restock_latency_days)} at a time` : "";
    lines.push(`Out of stock ${Math.round(insight.zero_share * 100)}% of days${wait}`);
  }
  if (insight.volatility !== null && insight.volatility !== undefined && insight.volatility >= 0.5) lines.push("Stock swings widely");
  if (insight.sources_change) {
    const count = Math.abs(insight.sources_change);
    lines.push(`${count} ${count === 1 ? "distributor" : "distributors"} ${insight.sources_change < 0 ? "stopped" : "started"} holding it`);
  }
  if (insight.concentration !== null && insight.concentration !== undefined && insight.concentration >= 0.8) lines.push("Nearly all stock at one distributor");
  const trend = insight.lead_time_trend;
  if (trend) lines.push(`Lead time ${formatLeadTime(trend.before)} → ${formatLeadTime(trend.after)} since ${trend.since}`);
  for (const item of insight.anomalies ?? []) lines.push(`${item.day}: ${item.from.toLocaleString()} → ${item.to.toLocaleString()} in one step`);
  const season = insight.seasonality;
  if (season) lines.push(`Highest in ${MONTHS[season.peak - 1]}, lowest in ${MONTHS[season.trough - 1]}`);
  return lines;
}
