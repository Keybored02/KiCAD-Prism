import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatDateTime } from "@/lib/format-date";
import { forgetServerState } from "@/lib/server-state";
import { chooseOption } from "@/test/select";
import type { User } from "@/types/auth";
import type { SavedBomCheckDetail } from "@/types/supply.generated";

vi.mock("./bom-checks-api", async (importOriginal) => ({ ...(await importOriginal<typeof import("./bom-checks-api")>()), getBomCheck: vi.fn(), checkBomAgain: vi.fn(), deleteBomCheck: vi.fn() }));
vi.mock("./part-sheet", () => ({ PartSheet: () => null }));

import { checkBomAgain, deleteBomCheck, getBomCheck } from "./bom-checks-api";
import { SavedBomCheckView } from "./saved-bom-check-view";
import { bomLineFixture, bomRollupFixture } from "./supply-test-fixtures";

const QA = { email: "qa@example.com", name: "Qa", role: "qa" } as User;
const readings = [
  { id: "r2", checked_at: "2026-01-08T10:00:00Z", checked_by_name: "Ann", settled: true },
  { id: "r1", checked_at: "2026-01-01T10:00:00Z", checked_by_name: "Ann", settled: true },
];
const line = (key: string, mpn: string) => ({ key, manufacturer: "Acme", mpn, lcsc: "", quantity: 1, references: ["R1"] });

function check(reading: Partial<SavedBomCheckDetail["reading"]> = {}, more: Partial<SavedBomCheckDetail> = {}): SavedBomCheckDetail {
  return {
    id: "s1", name: "Quote 12", file_name: "q.csv", build_quantity: 1, line_count: 2, created_by_name: "Ann", created_at: "2026-01-01T10:00:00Z", can_delete: true,
    lines: [line("a", "R-1"), line("b", "R-2")], readings,
    reading: {
      ...readings[0], progress: null, compared_to: "2026-01-01T10:00:00Z",
      changes: { a: [{ what: "status", before: "ok", after: "fatal" }, { what: "price", before: "1.00", after: "1.50", currency: "EUR" }] },
      lookup: {
        build_quantity: 1, attrition_percent: 0, attrition_by_part: null, rollup: bomRollupFixture({ lines: 2 }),
        lines: { a: bomLineFixture({ status: "fatal", stock: 5 }), b: bomLineFixture({ part_id: null, status: "ok", stock: null, not_kept: true }) },
      },
      ...reading,
    },
    ...more,
  };
}

const onReading = vi.fn();
const onDeleted = vi.fn();
const show = () => render(<SavedBomCheckView id="s1" reading={null} user={QA} onReading={onReading} onDeleted={onDeleted} />);

beforeEach(() => vi.clearAllMocks());
afterEach(() => { cleanup(); forgetServerState([]); });

describe("a saved BOM check", () => {
  it("says what changed since the check before, and which figures were not kept", async () => {
    vi.mocked(getBomCheck).mockResolvedValue(check());
    show();
    expect((await screen.findByRole("status")).textContent).toMatch(/^1 part changed since 1 Jan 2026/);
    const [, first, second] = screen.getAllByRole("row");
    expect(first.textContent).toContain("Status: OK → CriticalUnit price: €1.00 → €1.50");
    expect(within(second).getByText("Not kept")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Changed 1" }));
    expect(screen.queryByText("R-2")).toBeNull();
  });

  it("opens an earlier reading, and the last one without naming it", async () => {
    vi.mocked(getBomCheck).mockResolvedValue(check());
    show();
    await screen.findByRole("combobox", { name: "Checked on" });
    await chooseOption("Checked on", formatDateTime("2026-01-01T10:00:00Z"));
    expect(onReading).toHaveBeenLastCalledWith("r1");
  });

  it("checks again, and waits while the distributors answer", async () => {
    vi.mocked(getBomCheck).mockResolvedValue(check());
    vi.mocked(checkBomAgain).mockResolvedValue(check());
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Check again" }));
    await waitFor(() => expect(onReading).toHaveBeenCalledWith(null));
    cleanup();
    forgetServerState([]);
    const progress = { id: "q", kind: "bom", project_id: "", created_at: "", state: "running", done: 1, total: 2, failed: 0, reason: "" } as const;
    const open = { ...readings[0], id: "r3", settled: false };
    vi.mocked(getBomCheck).mockResolvedValue(check({ ...open, progress, compared_to: null, changes: {} }, { readings: [open, ...readings] }));
    show();
    expect((await screen.findByRole("status")).textContent).toBe("Checking: 1 of 2 parts read");
    expect((screen.getByRole("button", { name: "Check again" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("columnheader", { name: "Changes" })).toBeNull();
  });

  it("exports the reading on screen", async () => {
    vi.mocked(getBomCheck).mockResolvedValue(check());
    show();
    fireEvent.keyDown(await screen.findByRole("button", { name: "Export" }), { key: "Enter" });
    expect((await screen.findByRole("menuitem", { name: "Excel (XLSX)" })).getAttribute("href")).toBe("/api/supply/bom/checks/s1/export?format=xlsx&reading=r2");
    expect(screen.getByRole("menuitem", { name: "CSV" }).getAttribute("href")).toBe("/api/supply/bom/checks/s1/export?format=csv&reading=r2");
  });

  it("asks before deleting, and offers it only to who may", async () => {
    vi.mocked(getBomCheck).mockResolvedValue(check());
    vi.mocked(deleteBomCheck).mockResolvedValue(undefined);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Delete check" }));
    expect(deleteBomCheck).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    cleanup();
    forgetServerState([]);
    vi.mocked(getBomCheck).mockResolvedValue(check({}, { can_delete: false }));
    show();
    await screen.findByText("Quote 12");
    expect(screen.queryByRole("button", { name: "Delete check" })).toBeNull();
  });
});
