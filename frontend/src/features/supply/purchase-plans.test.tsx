import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlanLine, ProjectPurchasePlans, PurchasePlan } from "@/types/supply";

vi.mock("./supply-api", async (importOriginal) => ({ ...(await importOriginal<typeof import("./supply-api")>()), getPurchasePlans: vi.fn() }));

import { PurchasePlans } from "./purchase-plans";
import * as api from "./supply-api";
import { projectLineFixture } from "./supply-test-fixtures";
import { invalidateSupply } from "./use-loaded";

const line = (key: string, connector: string, overrides: Partial<PlanLine> = {}): PlanLine => ({
  key, connector_id: connector, cost: "10.00", currency: "EUR", need: 10, quantity: 10, packaging: "cut_tape", part_id: `p-${key}`, sku: `${key}-${connector}`, unit_price: "1", ...overrides,
});

const plan = (lines: PlanLine[], total: string, overrides: Partial<PurchasePlan> = {}): PurchasePlan => ({
  lines, total, goods: total, delivery: "0.00", extra_cost: "0.00", extra_pieces: 0, oldest_read: null, test_data: false,
  distributors: [...new Set(lines.map((item) => item.connector_id))].map((id) => ({
    connector_id: id, connector_name: `Shop ${id}`, provider: "demo", delivery: null, goods: "10.00", parts: 1, to_free_delivery: null,
  })),
  ...overrides,
});

const plans = (overrides: Partial<ProjectPurchasePlans> = {}): ProjectPurchasePlans => ({
  spares: "0", build_quantity: 50, currency: "EUR", variant: "", rates_day: null, without_rate: [], left_out: [], not_bought: [],
  current: plan([line("k1", "a"), line("k2", "b"), line("k4", "c")], "50.50"),
  cheapest: plan([line("k1", "a"), line("k2", "b")], "20.00"),
  fewer_deliveries: plan([line("k1", "a"), line("k2", "a")], "33.50"), ...overrides,
});

const parts = [
  projectLineFixture({ key: "k1", mpn: "GOOD-1", part_id: "p-k1" }),
  projectLineFixture({ key: "k2", mpn: "GOOD-2", part_id: "p-own" }),
  projectLineFixture({ key: "k3", mpn: "", references: "J1 J2", part_id: null }),
];

async function opened(found: ProjectPurchasePlans, canSetDelivery = true) {
  vi.mocked(api.getPurchasePlans).mockResolvedValue(found);
  render(<MemoryRouter><PurchasePlans projectId="prj" variant="Lite" boards={50} spares="0" parts={parts} canSetDelivery={canSetDelivery} /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Suggested purchase plans" }));
}

beforeEach(() => vi.clearAllMocks());
afterEach(async () => {
  cleanup();
  await invalidateSupply();
});

describe("PurchasePlans", () => {
  it("is worked out only once it is opened", () => {
    render(<MemoryRouter><PurchasePlans projectId="prj" variant="" boards={50} spares="0" parts={parts} canSetDelivery /></MemoryRouter>);
    expect(api.getPurchasePlans).not.toHaveBeenCalled();
  });

  it("starts from what buying costs now, says what each plan saves, and shows the lines nobody can sell", async () => {
    await opened(plans({
      not_bought: [{ key: "k3", manufacturer: "", mpn: "", reason: "not_tracked" }],
      cheapest: plan([line("k1", "a"), line("k2", "b")], "20.00", {
        delivery: "4.00", extra_pieces: 2, extra_cost: "3.00",
        distributors: [
          { connector_id: "a", connector_name: "Shop a", provider: "demo", delivery: "4.00", goods: "10.00", parts: 1, to_free_delivery: "2.00" },
          { connector_id: "b", connector_name: "Shop b", provider: "demo", delivery: null, goods: "10.00", parts: 1, to_free_delivery: null },
        ],
      }),
    }));
    const table = await screen.findByRole("table", { name: "Suggested purchase plans" });
    const [current, cheapest, fewer] = within(table).getAllByRole("row").slice(1);
    expect(current.textContent).toContain("Current");
    expect(current.textContent).not.toContain("Saves");
    expect(cheapest.textContent).toContain("Saves €30.50");
    expect(cheapest.textContent).toContain("€3.00 left over");
    expect(cheapest.textContent).toContain("1 not set");
    expect(fewer.textContent).toContain("Saves €17.00, 2 fewer deliveries");
    expect(within(fewer).getByRole("link", { name: "Not set" }).getAttribute("href")).toBe("/?section=supply&supplyView=sources");
    expect(within(fewer).getByRole("link", { name: /^Download/ }).getAttribute("href")).toBe("/api/supply/projects/prj/purchase-plans/fewer_deliveries.zip?build_quantity=50&spares=0&variant=Lite");
    expect(current.textContent, "how much of the BOM the total covers").toMatch(/\d of \d lines/);
    const left = screen.getByLabelText("Lines not bought");
    expect(within(left).queryByRole("list")).toBeNull();
    fireEvent.click(within(left).getByRole("button", { name: /not bought/ }));
    expect(left.textContent).toContain("J1 J2");
    expect(left.textContent).toContain("Not tracked");
    expect(screen.queryByText(/No cheaper way found/)).toBeNull();
  });

  it("opens one plan at a time on its lines, by distributor", async () => {
    await opened(plans({ fewer_deliveries: plan([line("k1", "a", { quantity: 12 })], "33.50") }));
    fireEvent.click(await screen.findByRole("button", { name: /^Cheapest/ }));
    const lines = screen.getByRole("table", { name: "Cheapest: lines" });
    expect(within(lines).getByText("k1-a")).toBeTruthy();
    expect(within(lines).getByText("alternate"), "GOOD-2 is bought as another part").toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Fewer deliveries/ }));
    expect(within(screen.getByRole("table", { name: "Fewer deliveries: lines" })).getByText("12")).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Cheapest: lines" })).toBeNull();
  });

  it("says when there is no cheaper way, and links the delivery cost only for those who can set it", async () => {
    await opened(plans({ cheapest: null, fewer_deliveries: null }), false);
    expect(await screen.findByText(/^No cheaper way found/)).toBeTruthy();
    expect(screen.getByText("Not set")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Not set" })).toBeNull();
  });

  it("says when no line can be bought", async () => {
    await opened(plans({ current: null, cheapest: null, fewer_deliveries: null, not_bought: [{ key: "k1", manufacturer: "Acme", mpn: "GOOD-1", reason: "no_stock" }] }));
    expect(await screen.findByText("No line can be bought")).toBeTruthy();
    expect(screen.queryByText("Not enough stock")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Lines not bought 1" }));
    expect(screen.getByText("Not enough stock")).toBeTruthy();
  });
});
