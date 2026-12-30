import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { forgetServerState } from "@/lib/server-state";
import type { User } from "@/types/auth";
import type { SupplyBomLookup } from "@/types/supply";
import type { SavedBomCheckDetail } from "@/types/supply.generated";
import { buildFileLines, guessMapping, parseTable } from "./bom-file-model";

vi.mock("./supply-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./supply-api")>()),
  lookupSupplyBom: vi.fn(),
}));
vi.mock("./tracking-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tracking-api")>()),
  startCheck: vi.fn(),
  getCheck: vi.fn(),
}));
vi.mock("./bom-checks-api", () => ({ listBomChecks: vi.fn(), getBomCheck: vi.fn(), saveBomCheck: vi.fn(), checkBomAgain: vi.fn(), deleteBomCheck: vi.fn() }));
vi.mock("./part-sheet", () => ({ PartSheet: ({ partId }: { partId: string | null }) => (partId ? <p>Sheet of {partId}</p> : null) }));

import { listBomChecks, saveBomCheck } from "./bom-checks-api";
import { BomFileView } from "./bom-file-view";
import * as api from "./supply-api";
import { bomBuyFixture, bomLineFixture, bomRollupFixture } from "./supply-test-fixtures";
import { getCheck, startCheck } from "./tracking-api";

const mocked = vi.mocked(api);

const rollup = bomRollupFixture({
  lines: 2, tracked: 1, not_tracked: 1, watched: 1, at_risk: 0, short: 0, priced: 1, lines_priced: 1, parts: 1, currency: "EUR",
  cost_build: "5.00", cost_per_board: "5.00", can_build: 10, limited_by: null, without_stock_data: 0, unchecked: 0, health: 8, health_status: "ok", health_assessed: 1, health_parts: 1,
});

const onOpenCheck = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listBomChecks).mockResolvedValue([]);
});
afterEach(() => { cleanup(); forgetServerState([]); });

const QA = { email: "qa@example.com", name: "Qa", role: "qa" } as User;

async function choose(text: string, name = "bom.csv") {
  const file = new File([text], name, { type: "text/csv" });
  Object.defineProperty(file, "text", { value: () => Promise.resolve(text) });
  fireEvent.change(screen.getByLabelText(/BOM file/), { target: { files: [file] } });
  await screen.findByLabelText("Boards to build");
}

const CSV = 'Reference,Qty,Manufacturer,MPN\nR1,1,Acme,"R-10K"\nR2,1,acme,R-10K\nU1,2,Globex,"LM,358"\nTP1,1,,\n';

describe("reading a BOM file", () => {
  it("handles quotes, other delimiters and blank lines", () => {
    expect(parseTable(CSV)).toEqual([["Reference", "Qty", "Manufacturer", "MPN"], ["R1", "1", "Acme", "R-10K"], ["R2", "1", "acme", "R-10K"], ["U1", "2", "Globex", "LM,358"], ["TP1", "1", "", ""]]);
    expect(parseTable("MPN;Qty\r\nA-1;2\r\n\r\nB-2;3\r\n")).toEqual([["MPN", "Qty"], ["A-1", "2"], ["B-2", "3"]]);
    expect(parseTable('a\t"b ""quoted"""\n')).toEqual([["a", 'b "quoted"']]);
  });

  it("guesses the columns from the header and leaves the rest empty", () => {
    expect(guessMapping(["Reference", "Qty", "Manufacturer", "MPN"])).toEqual({ manufacturer: 2, mpn: 3, lcsc: null, quantity: 1, references: 0 });
    expect(guessMapping(["Foo", "LCSC Part #"])).toEqual({ manufacturer: null, mpn: null, lcsc: 1, quantity: null, references: null });
  });

  it("adds rows that are the same part and counts rows without a number", () => {
    const rows = parseTable(CSV).slice(1);
    const { lines, skipped } = buildFileLines(rows, { manufacturer: 2, mpn: 3, lcsc: null, quantity: 1, references: 0 });
    expect(skipped).toBe(1);
    expect(lines.map((line) => [line.mpn, line.quantity, line.references])).toEqual([["R-10K", 2, ["R1", "R2"]], ["LM,358", 2, ["U1"]]]);
  });

  it("keeps a row with only an LCSC number, and ignores one that does not look like one", () => {
    const rows = parseTable("MPN,LCSC\nLM358DR,C5423\n,c7950\n,n/a\n").slice(1);
    const { lines, skipped } = buildFileLines(rows, { manufacturer: null, mpn: 0, lcsc: 1, quantity: null, references: null });
    expect(skipped).toBe(1);
    expect(lines.map((line) => [line.key, line.mpn, line.lcsc])).toEqual([[" | lm358dr", "LM358DR", "C5423"], ["lcsc | c7950", "", "C7950"]]);
  });
});

describe("the BOM file view", () => {
  it("maps the columns, checks the parts and shows what was found", async () => {
    const lookup: SupplyBomLookup = {
      build_quantity: 5, attrition_percent: 0, attrition_by_part: null, rollup,
      lines: { "acme | r10k": bomLineFixture({ state: "tracked", part_id: "p1", manufacturer_match: "exact", need: 10, watched: true, status: "ok", stock: 500, short: false, buy: null }) },
    };
    mocked.lookupSupplyBom.mockResolvedValue(lookup);
    render(<BomFileView user={QA} onOpenCheck={onOpenCheck} />);
    const file = new File([CSV], "bom.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: () => Promise.resolve(CSV) });
    fireEvent.change(screen.getByLabelText(/BOM file/), { target: { files: [file] } });
    expect(await screen.findByText(/4 rows/)).toBeTruthy();
    expect(screen.getByText("bom.csv")).toBeTruthy();
    expect((screen.getByLabelText("Manufacturer part number") as HTMLSelectElement).value).toBe("3");
    fireEvent.change(screen.getByLabelText("Boards to build"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Check 2 distinct parts" }));
    await waitFor(() => expect(mocked.lookupSupplyBom).toHaveBeenCalled());
    expect(mocked.lookupSupplyBom.mock.calls[0][0]).toEqual([
      { key: "acme | r10k", manufacturer: "Acme", mpn: "R-10K", quantity: 2 },
      { key: "globex | lm,358", manufacturer: "Globex", mpn: "LM,358", quantity: 2 },
    ]);
    expect(mocked.lookupSupplyBom.mock.calls[0][1]).toMatchObject({ buildQuantity: 5, attritionPercent: 0 });
    expect(await screen.findByText("Stock covers 5 boards")).toBeTruthy();
    expect(screen.getByText("R-10K")).toBeTruthy();
  });

  it("hides a check's answer when the lines or build it was worked out from change", async () => {
    const lookup: SupplyBomLookup = {
      build_quantity: 5, attrition_percent: 0, attrition_by_part: null, rollup,
      lines: { "acme | r10k": bomLineFixture({ state: "tracked", part_id: "p1", manufacturer_match: "exact", need: 10, watched: true, status: "ok", stock: 500, short: false, buy: null }) },
    };
    mocked.lookupSupplyBom.mockResolvedValue(lookup);
    render(<BomFileView user={QA} onOpenCheck={onOpenCheck} />);
    const file = new File([CSV], "bom.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: () => Promise.resolve(CSV) });
    fireEvent.change(screen.getByLabelText(/BOM file/), { target: { files: [file] } });
    fireEvent.change(await screen.findByLabelText("Boards to build"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Check 2 distinct parts" }));
    expect(await screen.findByText("Stock covers 5 boards")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Boards to build"), { target: { value: "7" } });
    expect(screen.queryByText("Stock covers 5 boards")).toBeNull();
    expect(screen.queryByText("R-10K")).toBeNull();
    fireEvent.change(screen.getByLabelText("Boards to build"), { target: { value: "5" } });
    expect(await screen.findByText("Stock covers 5 boards")).toBeTruthy();
    expect(screen.getByText("R-10K")).toBeTruthy();
  });

  it("shows a project BOM's columns, filters by what needs a look and opens a part", async () => {
    mocked.lookupSupplyBom.mockResolvedValue({
      build_quantity: 1, attrition_percent: 0, attrition_by_part: null, rollup,
      lines: {
        "acme | r10k": bomLineFixture({ part_id: "p1", watched: true, status: "ok", stock: 500, short: false, buy: bomBuyFixture({ connector_name: "Mouser" }) }),
        "globex | lm,358": bomLineFixture({ part_id: "p2", watched: false, status: "error", stock: 0, short: true, lifecycle: "obsolete", buy: null }),
      },
    });
    render(<BomFileView user={QA} onOpenCheck={onOpenCheck} />);
    await choose(CSV);
    fireEvent.click(screen.getByRole("button", { name: "Check 2 distinct parts" }));
    await screen.findByText("Mouser");
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Reference", "Manufacturer Part Number", "Manufacturer", "Qty", "Supply", "Stock", "Stores", "Unit price", "Extended", "Distributor", "Lead time",
    ]);
    expect(screen.getByRole("group", { name: "Needs a look" }).textContent).toBe("Short for this build1Not priced1End of life1");
    fireEvent.click(screen.getByRole("button", { name: /End of life/ }));
    expect(screen.queryByText("R-10K")).toBeNull();
    expect(screen.getByText("LM,358")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /End of life/ }));
    fireEvent.change(screen.getByLabelText("Search parts"), { target: { value: "r2" } });
    fireEvent.submit(screen.getByRole("search"));
    expect(screen.queryByText("LM,358")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show part details" }));
    expect(await screen.findByText("Sheet of p1")).toBeTruthy();
  });

  it("checks the parts nobody reads once, and says which lack a manufacturer", async () => {
    mocked.lookupSupplyBom.mockResolvedValue({
      build_quantity: 1, attrition_percent: 0, attrition_by_part: null, rollup,
      lines: {
        "acme | r10k": { state: "unknown", part_id: null, manufacturer_match: null, in_library: false, need: 1, stores: null },
        " | tps1": { state: "unknown", part_id: null, manufacturer_match: null, in_library: false, need: 1, stores: null },
      },
    });
    const progress = { id: "c1", kind: "bom", project_id: "", created_at: "2026-01-01T00:00:00Z", state: "running", done: 0, total: 1, failed: 0, reason: "" } as const;
    vi.mocked(startCheck).mockResolvedValue({ id: "c1", parts: 1, already_tracked: 0, skipped: [], progress });
    vi.mocked(getCheck).mockResolvedValue(progress);
    render(<BomFileView user={QA} onOpenCheck={onOpenCheck} />);
    await choose("Manufacturer,MPN\nAcme,R-10K\n,TPS-1\n");
    fireEvent.click(screen.getByRole("button", { name: "Check 2 distinct parts" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check once (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Check (1)" }));
    await waitFor(() => expect(startCheck).toHaveBeenCalled());
    expect(vi.mocked(startCheck).mock.calls[0].slice(0, 2)).toEqual(["bom", ""]);
    expect(vi.mocked(startCheck).mock.calls[0][2]).toMatchObject([{ manufacturer: "Acme", mpn: "R-10K" }]);
    expect(screen.getByText("1 unchecked without a manufacturer")).toBeTruthy();
  });

  it("saves the lines under the file's name, never the file", async () => {
    mocked.lookupSupplyBom.mockResolvedValue({ build_quantity: 3, attrition_percent: 0, attrition_by_part: null, rollup, lines: {} });
    vi.mocked(saveBomCheck).mockResolvedValue({ id: "s1" } as SavedBomCheckDetail);
    render(<BomFileView user={QA} onOpenCheck={onOpenCheck} />);
    await choose(CSV, "Customer quote.csv");
    fireEvent.change(screen.getByLabelText("Boards to build"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Check 2 distinct parts" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save check" }));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Customer quote");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onOpenCheck).toHaveBeenCalledWith("s1"));
    expect(vi.mocked(saveBomCheck).mock.calls[0][0]).toEqual({
      name: "Customer quote", file_name: "Customer quote.csv", build_quantity: 3,
      lines: [
        { key: "acme | r10k", manufacturer: "Acme", mpn: "R-10K", lcsc: "", quantity: 2, references: ["R1", "R2"] },
        { key: "globex | lm,358", manufacturer: "Globex", mpn: "LM,358", lcsc: "", quantity: 2, references: ["U1"] },
      ],
    });
  });

  it("lists the saved checks until a file is read", async () => {
    vi.mocked(listBomChecks).mockResolvedValue([{
      id: "s1", name: "Quote 12", file_name: "q.csv", build_quantity: 10, line_count: 2, created_by_name: "Ann", created_at: "2026-01-01T10:00:00Z",
      checked_at: "2026-01-08T10:00:00Z", running: false, rollup: { ...rollup, unchecked: 1 },
    }]);
    render(<BomFileView user={QA} onOpenCheck={onOpenCheck} />);
    const row = await screen.findByRole("button", { name: /Quote 12/ });
    expect(row.textContent).toContain("2 parts · 10 boards · €5.00 · 1 unchecked");
    fireEvent.click(row);
    expect(onOpenCheck).toHaveBeenCalledWith("s1");
    await choose(CSV);
    expect(screen.queryByText("Quote 12")).toBeNull();
  });

  it("reads a file dropped on the zone", async () => {
    render(<BomFileView user={QA} onOpenCheck={onOpenCheck} />);
    const file = new File([CSV], "dropped.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: () => Promise.resolve(CSV) });
    fireEvent.drop(screen.getByTestId("bom-drop-zone"), { dataTransfer: { files: [file] } });
    expect(await screen.findByText("dropped.csv")).toBeTruthy();
    expect(screen.getByLabelText("Manufacturer part number")).toBeTruthy();
  });
});
