import { describe, expect, it } from "vitest";

import type { MarketBehaviour, SupplyInsight } from "@/types/supply";
import { insightBasis, insightLines } from "./insight-text";
import { behaviourLines } from "./market-behaviour-text";

const insight = (overrides: Partial<SupplyInsight>) => ({
  confidence: "medium", trend: "falling", decrease_per_day: 120, beyond_year: false, days_to_zero: 21, pace: null, recent_decrease_per_day: null, days_to_zero_recent: null,
  days_to_threshold: null, restocks: 0, restock_interval_days: null, restock_expected_in_days: null, inputs: { points: 30, span_days: 40, points_in_run: 12 }, ...overrides,
}) as SupplyInsight;

describe("the stock trend in words", () => {
  it("gives the figures first and nothing else", () => {
    expect(insightLines(insight({
      pace: "accelerating", recent_decrease_per_day: 200, days_to_zero_recent: 1, restocks: 2, restock_interval_days: 30, restock_expected_in_days: -3, lead_gap_days: 12, zero_share: 0.3,
      lead_time_trend: { before: 56, after: 112, since: "2026-10-01" }, anomalies: [{ day: "2026-12-03", from: 900, to: 100 }], seasonality: { peak: 5, trough: 11, months: 12 },
    } as unknown as Partial<SupplyInsight>))).toEqual([
      "−120 a day", "Runs out in 21 days", "Recently −200 a day, runs out in 1 day", "Restocked 2 times, every 30 days or so, next is 3 days late", "Runs out 12 days before a new order arrives",
      "Out of stock 30% of days", "Lead time 8 w → 16 w since 2026-10-01", "2026-12-03: 900 → 100 in one step", "Highest in May, lowest in November",
    ]);
    expect(insightBasis(insight({}))).toBe("30 readings over 40 days, 12 since the last restock");
  });

  it("says how distributors move together", () => {
    expect(behaviourLines({
      repricing: { North: 14 }, leadership: { changes: 20, followed_share: 0.6, leader: "North" }, exchange: { South: { currency: "USD", from: "2026-10-01", in_base_percent: 5, exchange_percent: -2 } },
      restock_order: null, arrivals: { on_time_share: 0.8, median_delay_days: 4 },
    } as unknown as MarketBehaviour)).toEqual([
      "North changes price every 14 days or so", "60% of 20 price changes followed within 2 weeks", "North usually moves first", "South: +5% since 2026-10-01, -2% from the USD rate",
      "80% of arrivals within a week of the announced date, typically 4 days late",
    ]);
  });
});
