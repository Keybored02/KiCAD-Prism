import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { fetchApi } from "@/lib/api";
import { WorkflowsPanel } from "./workflows-panel";

vi.mock("@/lib/api", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/lib/api")>(),
    fetchApi: vi.fn(),
}));

describe("the log of a workflow", () => {
    it.each([["completed", "Completed"], ["failed", "Failed"], ["cancelled", "Cancelled"]])(
        "names the workflow and shows that it is %s", async (status, label) => {
            vi.mocked(fetchApi).mockImplementation(async (input) => {
                const url = String(input);
                if (url.endsWith("/workflows")) return Response.json({ job_id: "j1" });
                if (url.includes("/logs")) return Response.json({ lines: ["first", "second"] });
                return Response.json({ job_id: "j1", status });
            });
            const { container } = render(<WorkflowsPanel projectId="p1" user={null} canRun />);
            fireEvent.click(screen.getByRole("button", { name: /3D Renders/ }));

            expect(await screen.findByText(label)).toBeInTheDocument();
            expect(screen.getAllByRole("heading", { name: "3D Renders" })).toHaveLength(2);
            expect(container.querySelector("pre")).toHaveTextContent("first second");
        });
});
