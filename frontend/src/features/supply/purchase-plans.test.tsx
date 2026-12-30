import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlanLine, ProjectPurchasePlans, PurchasePlan } from "@/types/supply";

vi.mock("./supply-api", async (importOriginal) => ({ ...(await importOriginal<typeof import("./supply-api")>()), getPurchasePlans: vi.fn() }));

import { PurchasePlans } from "./purchase-plans";
import { costsMore, planRows } from "./purchase-plans-model";
import * as api from "./supply-api";
import { projectLineFixture } from "./supply-test-fixtures";
import { invalidateSupply } from "./use-loaded";

const line = (key: string, connector: string, overrides: Partial<PlanLine> = {}): PlanLine => ({
  key, connector_id: connector, cost: "10.00", currency: "EUR", need: 10, quantity: 10, packaging: "cut_tape", part_id: `p-${key}`, sku: `${key}-${connector}`, unit_price: "1", ...overrides,
});

const plan = (lines: PlanLine[], total: string, overrides: Partial<PurchasePlan> = {}): PurchasePlan => ({
  lines, total, goods: total, delivery: "0.00", extra_cost: "0.00", extra_pieces: 0, missing: [], oldest_read: null, test_data: false,
  distributors: [...new Set(lines.map((item) => item.connector_id))].map((id) => ({
    connector_id: id, connector_name: `Shop ${id}`, provider: "demo", delivery: null, goods: "10.00", parts: 1, to_free_delivery: null,
  })),
  ...overrides,
});

const plans = (overrides: Partial<ProjectPurchasePlans> = {}): ProjectPurchasePlans => ({
  attrition_percent: 0, build_quantity: 50, currency: "EUR", variant: "", rates_day: null, without_rate: [], left_out: [], not_bought: [], preferred: null,
  lowest_total: plan([line("k1", "a"), line("k2", "b")], "20.00"),
  fewest: plan([line("k1", "a"), line("k2", "a")], "23.50"),
  fewer: [], ...overrides,
});

const parts = [
  projectLineFixture({ key: "k1", mpn: "GOOD-1", part_id: "p-k1" }),
  projectLineFixture({ key: "k2", mpn: "GOOD-2", part_id: "p-own" }),
  projectLineFixture({ key: "k3", mpn: "", references: "J1 J2", part_id: null }),
];

async function opened(found: ProjectPurchasePlans) {
  vi.mocked(api.getPurchasePlans).mockResolvedValue(found);
  render(<PurchasePlans projectId="prj" variant="Lite" boards={50} parts={parts} />);
  fireEvent.click(screen.getByRole("button", { name: "Purchase plans" }));
}

beforeEach(() => vi.clearAllMocks());
afterEach(async () => {
  cleanup();
  await invalidateSupply();
});

describe("PurchasePlans", () => {
  it("is worked out only once it is opened", async () => {
    render(<PurchasePlans projectId="prj" variant="" boards={50} parts={parts} />);
    expect(api.getPurchasePlans).not.toHaveBeenCalled();
  });

  it("compares the plans and always shows the lines nobody can sell", async () => {
    await opened(plans({
      fewer: [], not_bought: [{ key: "k3", manufacturer: "", mpn: "", reason: "not_tracked" }],
      lowest_total: plan([line("k1", "a"), line("k2", "b")], "20.00", {
        delivery: "4.00", extra_pieces: 2, extra_cost: "3.00",
        distributors: [
          { connector_id: "a", connector_name: "Shop a", provider: "demo", delivery: "4.00", goods: "10.00", parts: 1, to_free_delivery: "2.00" },
          { connector_id: "b", connector_name: "Shop b", provider: "demo", delivery: null, goods: "10.00", parts: 1, to_free_delivery: null },
        ],
      }),
    }));
    const table = await screen.findByRole("table", { name: "Purchase plans" });
    const [lowest, fewest] = within(table).getAllByRole("row").slice(1);
    expect(lowest.textContent).toContain("€3.00 left over");
    expect(lowest.textContent).toContain("1 not set");
    expect(fewest.textContent).toContain("€3.50 more");
    expect(fewest.textContent).toContain("Not set");
    expect(within(fewest).getByRole("link").getAttribute("href")).toBe("/api/supply/projects/prj/purchase-plans/fewest.zip?build_quantity=50&variant=Lite");
    const left = screen.getByRole("region", { name: "Lines no plan buys" });
    expect(left.textContent).toContain("J1 J2");
    expect(left.textContent).toContain("Not tracked");
    expect(screen.getByText("Without VAT and duties")).toBeTruthy();
  });

  it("opens a plan on its lines, by distributor, with what only others have", async () => {
    await opened(plans({ fewest: plan([line("k1", "a", { quantity: 12 })], "10.00", { missing: ["k2"] }) }));
    fireEvent.click(await screen.findByRole("button", { name: "Lowest total" }));
    const lines = screen.getByRole("table", { name: "Lowest total: lines" });
    expect(within(lines).getByText("k1-a")).toBeTruthy();
    expect(within(lines).getByText("alternate"), "GOOD-2 is bought as another part").toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fewest distributors" }));
    const fewer = screen.getByRole("table", { name: "Fewest distributors: lines" });
    expect(fewer.textContent).toContain("Only at other distributorsGOOD-2");
    expect(within(fewer).getByText("12")).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Lowest total: lines" }), "one plan is open at a time").toBeNull();
  });

  it("says when no line can be bought", async () => {
    await opened(plans({ lowest_total: null, fewest: null, not_bought: [{ key: "k1", manufacturer: "Acme", mpn: "GOOD-1", reason: "no_stock" }] }));
    expect(await screen.findByText("No line can be bought")).toBeTruthy();
    expect(screen.getByText("Not enough stock at any distributor")).toBeTruthy();
  });
});

describe("planRows", () => {
  it("shows two plans that buy the same once and names the smaller ones by their distributors", () => {
    const same = plans().lowest_total;
    const one = plan([line("k1", "a")], "10.00", { missing: ["k2"] });
    expect(planRows(plans({ fewest: same, preferred: same, fewer: [one] })).map((row) => [row.name, row.label])).toEqual([
      ["lowest_total", "Lowest total, fewest distributors, preferred distributors"], ["1", "Only 1 distributor"],
    ]);
  });

  it("compares the total only of plans that buy every line", () => {
    const { lowest_total: lowest, fewest } = plans();
    expect(costsMore(fewest as PurchasePlan, lowest)).toBe(3.5);
    expect(costsMore(lowest as PurchasePlan, lowest)).toBeNull();
    expect(costsMore(plan([line("k1", "a")], "30.00", { missing: ["k2"] }), lowest)).toBeNull();
  });
});
