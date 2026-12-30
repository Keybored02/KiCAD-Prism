import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AssessmentSettings } from "@/types/supply";

vi.mock("./supply-api", async (importOriginal) => ({ ...(await importOriginal<typeof import("./supply-api")>()), listSupplyConnectors: vi.fn() }));

import { DeliveryCosts } from "./delivery-costs";
import { PreferredDistributors } from "./preferred-distributors";
import * as api from "./supply-api";
import { connectorFixture } from "./supply-test-fixtures";
import { invalidateSupply } from "./use-loaded";

let kept: AssessmentSettings["delivery"];

function Settings() {
  const [draft, setDraft] = useState({ base_currency: "EUR", delivery: {} } as AssessmentSettings);
  kept = draft.delivery;
  return <DeliveryCosts draft={draft} currencies={["EUR", "USD"]} onChange={setDraft} />;
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.mocked(api.listSupplyConnectors).mockResolvedValue([
    connectorFixture({ id: "c1", display_name: "North", currency: "USD" }),
    connectorFixture({ id: "c2", display_name: "Assembly", assembly_only: true }),
    connectorFixture({ id: "c3", display_name: "Closed", enabled: false }),
  ]);
});
afterEach(async () => {
  cleanup();
  await invalidateSupply();
});

describe("DeliveryCosts", () => {
  it("keeps a cost in the distributor's currency, its free limit, and drops both when the cost is cleared", async () => {
    render(<Settings />);
    await screen.findByText("North");
    expect(screen.queryByText("Assembly")).toBeNull();
    expect(screen.queryByText("Closed")).toBeNull();
    expect((screen.getByLabelText("Free delivery from, North") as HTMLInputElement).disabled).toBe(true);
    type("Delivery cost of North", "7,50");
    expect(kept).toEqual({ c1: { cost: "7.50", free_from: null, currency: "USD" } });
    type("Free delivery from, North", "50");
    expect(kept.c1.free_from).toBe("50");
    type("Free delivery from, North", "");
    expect(kept.c1.free_from).toBeNull();
    type("Delivery cost of North", "");
    expect(kept).toEqual({});
  });

  it("does not take what is not an amount, and puts back the last one", async () => {
    render(<Settings />);
    await screen.findByText("North");
    type("Delivery cost of North", "8");
    type("Delivery cost of North", "8 euro");
    expect(kept.c1.cost).toBe("8");
    const field = screen.getByLabelText("Delivery cost of North") as HTMLInputElement;
    fireEvent.blur(field);
    expect(field.value).toBe("8");
  });
});

describe("PreferredDistributors", () => {
  it("keeps the order it shows as soon as it is turned on", async () => {
    vi.mocked(api.listSupplyConnectors).mockResolvedValue([connectorFixture({ id: "c2", display_name: "South" }), connectorFixture({ id: "c1", display_name: "North" })]);
    const changed = vi.fn();
    const draft = { prefer_distributors: false, distributor_order: [] as string[] } as AssessmentSettings;
    const { rerender } = render(<PreferredDistributors draft={draft} onChange={changed} />);
    await waitFor(() => expect(api.listSupplyConnectors).toHaveBeenCalled());
    rerender(<PreferredDistributors draft={{ ...draft, prefer_distributors: true }} onChange={changed} />);
    await screen.findByText("North");
    rerender(<PreferredDistributors draft={draft} onChange={changed} />);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(changed).toHaveBeenCalledWith({ prefer_distributors: true, distributor_order: ["c1", "c2"] });
  });
});
