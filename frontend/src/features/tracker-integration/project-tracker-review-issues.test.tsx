import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fetchApi } from "@/lib/api";
import { trackerUiMocks } from "@/lib/trackers-client-fixtures";
import type { ReviewIssuesOption } from "@/types/trackers";

import { ProjectTrackerSettingsPanel } from "./project-tracker-settings";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/api", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/lib/api")>(),
    fetchApi: vi.fn(),
}));

const puts = () => vi.mocked(fetchApi).mock.calls
    .filter(([, init]) => init?.method === "PUT")
    .map(([, init]) => JSON.parse(String(init?.body)).reviewIssues);

function mount(reviewIssues?: ReviewIssuesOption, isAdmin = true) {
    const settings = { ...trackerUiMocks.projectSettings, reviewIssues };
    vi.mocked(fetchApi).mockImplementation(async (url) => new Response(JSON.stringify(
        String(url).endsWith("/connectors") ? [trackerUiMocks.connector] : String(url).endsWith("/repositories") ? [] : settings,
    ), { status: 200, headers: { "Content-Type": "application/json" } }));
    render(<ProjectTrackerSettingsPanel projectId="p1" isAdmin={isAdmin} />);
}
const box = () => screen.findByRole("checkbox", { name: "Show repository issues in Review" });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
});

describe("Repository issues setting", () => {
    it("is off until an admin turns it on, and says first who will see the issues", async () => {
        mount();
        expect(await box()).not.toBeChecked();
        expect(await box()).toHaveAccessibleDescription(/Prism reads them with its own account.*on GitHub/);
        expect(screen.queryByRole("combobox", { name: "Which issues" })).toBeNull();
        fireEvent.click(await box());
        expect(screen.getByRole("combobox", { name: "Which issues" })).toHaveTextContent("All open issues");
        save();
        await waitFor(() => expect(puts()).toEqual([{ mode: "all", label: null }]));
    });

    it("does not save a label that is missing", async () => {
        mount({ mode: "label", label: "board:power" });
        const label = await screen.findByRole("textbox", { name: "Label" });
        fireEvent.change(label, { target: { value: " " } });
        save();
        expect(await screen.findByText("Enter the label of the issues to show in Review.")).toBeInTheDocument();
        fireEvent.change(label, { target: { value: "firmware" } });
        save();
        await waitFor(() => expect(puts()).toEqual([{ mode: "label", label: "firmware" }]));
    });

    it("is only text for everyone else", async () => {
        mount({ mode: "label", label: "board:power" }, false);
        expect(await screen.findByText("Open issues labelled board:power")).toBeInTheDocument();
        expect(screen.queryByRole("checkbox", { name: "Show repository issues in Review" })).toBeNull();
    });
});
