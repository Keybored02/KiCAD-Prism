import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { bomBuyFixture, bomLineFixture } from "./supply-test-fixtures";
import type { SupplyBomBuy } from "@/types/supply";

vi.mock("./bom-forecast-line", () => ({ BomForecastLine: () => null }));

import { BomRowDrawer } from "./bom-row-drawer";

function show(buy: Partial<SupplyBomBuy>) {
  const line = { key: "k", manufacturer: "Acme", mpn: "MPN-1", quantity: 1, references: ["R1"] };
  render(
    <BomRowDrawer lines={[line as never]} results={{ k: bomLineFixture({ need: 8, buy: bomBuyFixture(buy) }) }} canWatch={false} busyKey={null} onClose={vi.fn()} onWatch={vi.fn()} onOpenPart={vi.fn()} />,
  );
  return document.body.textContent ?? "";
}

afterEach(cleanup);

describe("what a line buys", () => {
  it("says how much a higher price break saves", () => {
    const text = show({ quantity: 10, unit_price: "0.7", extended: "7", waste: 2, waste_cost: "1.4", saving: { needed: 8, amount: "0.2", currency: "EUR" } });
    expect(text).toMatch(/10 instead of 8, saves .*0\.20/);
    expect(screen.queryByText(/smallest order/)).toBeNull();
  });

  it("says why more is bought for a minimum order, and that a cheaper break isn't in stock", () => {
    const text = show({ quantity: 10, waste: 2, waste_cost: "2", next_break: { quantity: 100, unit_price: "0.05", extra: "-5" } });
    expect(text).toMatch(/because of the smallest order/);
    expect(text).toMatch(/costs .*5\.00 less in total, but there aren't that many in stock/);
  });
});
