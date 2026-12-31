import { describe, expect, it } from "vitest";

import type { SupplyBomLookup } from "@/types/supply";
import { fileRows, sortRows } from "./bom-file-rows";
import { bomBuyFixture, bomLineFixture, bomRollupFixture } from "./supply-test-fixtures";

const line = (key: string, mpn: string, quantity = 1) => ({ key, manufacturer: "Acme", mpn, quantity, references: ["R1", "R2"] });
const lines = [line("a", "R-10", 2), line("b", "R-9"), line("c", "R-1")];

function lookup(converted = false): SupplyBomLookup {
  const buy = bomBuyFixture({ quantity: 10, unit_price: "1.10", currency: "USD", extended: "11.00", in_base: "10.00" });
  return {
    build_quantity: 5, attrition_percent: 0, attrition_by_part: null, rollup: bomRollupFixture({ converted, currency: converted ? "EUR" : "USD" }),
    lines: { a: bomLineFixture({ need: 10, stock: 3, short: true, buy }), b: bomLineFixture({ need: 5, stock: 40, buy, bought_with: "a" }) },
  };
}

describe("the lines of a BOM file as a project's", () => {
  it("costs a line in the total's currency, once when it is bought with another", () => {
    const [first, second, unknown] = fileRows(lines, lookup());
    expect(first.part).toMatchObject({ references: "R1 R2", need: 10, stock: 3, short: true, unit_price_in_total: "1.10", line_cost: "11.00", buy_quantity: 10 });
    expect(second.part.line_cost).toBeNull();
    expect(unknown.part).toMatchObject({ state: "unknown", part_id: null, stock: null, line_cost: null });
    expect(fileRows(lines, lookup(true))[0].part).toMatchObject({ unit_price: "1.10", unit_price_in_total: "1", line_cost: "10.00" });
  });

  it("sorts by a column with the lines without a value last, and keeps the file's order otherwise", () => {
    const rows = fileRows(lines, lookup());
    const order = (sort: string) => sortRows(rows, sort).map((row) => row.line.key).join("");
    expect(order("")).toBe("abc");
    expect(order("part:asc")).toBe("cba");
    expect(order("stock:desc")).toBe("bac");
    expect(order("stock:asc")).toBe("abc");
    expect(order("per_board:desc")).toBe("abc");
  });
});
