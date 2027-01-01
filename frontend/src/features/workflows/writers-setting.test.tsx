import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { fetchJson } from "@/lib/api";
import { forgetServerState } from "@/lib/server-state";
import { WorkflowWritersSetting } from "./writers-setting";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), fetchJson: vi.fn() }));

afterEach(() => forgetServerState(["settings"]));

it("leaves the writing of workflows to administrators", async () => {
    let onlyAdmins = false;
    vi.mocked(fetchJson).mockImplementation(async (_, init) => {
        if (init?.method === "PUT") onlyAdmins = JSON.parse(String(init.body)).only_admins;
        return { only_admins: onlyAdmins };
    });
    render(<WorkflowWritersSetting />);
    const setting = await screen.findByRole("switch", { name: "Only administrators can edit workflows" });
    await waitFor(() => expect(setting).toBeEnabled());
    fireEvent.click(setting);
    await waitFor(() => expect(setting).toBeChecked());
    expect(onlyAdmins).toBe(true);
});
