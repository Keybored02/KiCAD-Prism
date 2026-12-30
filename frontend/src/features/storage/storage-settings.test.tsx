import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { fetchJson } from "@/lib/api";
import { forgetServerState } from "@/lib/server-state";

import type { OldFiles } from "./api";
import { StorageSettings } from "./storage-settings";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), fetchJson: vi.fn() }));

const none = { count: 0, bytes: 0 };
const old: OldFiles = { builds: { count: 3, bytes: 3072 }, plugins: { count: 1, bytes: 2048 }, files: none };
let saved: number | null;

beforeEach(() => {
    saved = null;
    vi.mocked(fetchJson).mockImplementation(async (url, init) => {
        if (String(url).includes("/old?")) return String(url).endsWith("days=90") ? old : { builds: none, plugins: none, files: none };
        if (init?.method === "PUT") saved = JSON.parse(String(init.body)).delete_after_days;
        return { used: { ...old, builds: { count: 5, bytes: 5120 }, runs: { count: 1, bytes: 1024 } }, delete_after_days: saved };
    });
});
afterEach(() => {
    cleanup();
    forgetServerState(["settings"]);
});

const days = () => screen.getByLabelText("Delete them after");

it("shows what is used, and what would go before it is turned on", async () => {
    render(<StorageSettings />);
    const list = await screen.findByRole("list", { name: "Storage" });
    expect([...list.children].map((row) => row.textContent)).toEqual([
        "Release builds5 builds · 5 KB", "Workflow runs1 run · 1 KB", "Plugins1 file · 2 KB", "Files uploaded for workflowsNone",
    ]);
    expect(await screen.findByText("Old enough now: 3 release builds (3 KB), 1 plugin file (2 KB).")).toBeVisible();
    expect(screen.getByText("Off")).toBeVisible();
    fireEvent.change(days(), { target: { value: "365" } });
    expect(await screen.findByText("Nothing to delete is older than 365 days.")).toBeVisible();
    expect(saved).toBeNull();
});

it("turns it on, changes the days and turns it off", async () => {
    render(<StorageSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn on" }));
    expect(await screen.findByText("On")).toBeVisible();
    expect(saved).toBe(90);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    for (const wrong of ["", "0", "1.5", "4000"]) {
        fireEvent.change(days(), { target: { value: wrong } });
        expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
        expect(screen.getByText("From 1 to 3650 days")).toBeVisible();
    }
    fireEvent.change(days(), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toBe(30));
    await waitFor(() => expect(screen.getByRole("button", { name: "Turn off" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(await screen.findByText("Off")).toBeVisible();
    expect(saved).toBeNull();
});
