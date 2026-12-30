import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fetchApi } from "@/lib/api";
import * as serverState from "@/lib/server-state";
import { WorkflowsPanel } from "./workflows-panel";

vi.mock("@/lib/api", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/lib/api")>(),
    fetchApi: vi.fn(),
}));

let result: Record<string, unknown>;

async function runDesignOutputs() {
    render(<WorkflowsPanel projectId="p1" user={null} canRun checkoutBranch="main" />);
    fireEvent.click(screen.getByRole("button", { name: /Design Outputs/ }));
    expect(await screen.findByText("Completed")).toBeInTheDocument();
}

describe("WorkflowsPanel", () => {
    beforeEach(() => {
        vi.mocked(fetchApi).mockImplementation(async (input) => {
            const url = String(input);
            if (url.endsWith("/workflows")) return Response.json({ job_id: "j1" });
            if (url.includes("/logs")) return Response.json({ lines: ["Running"] });
            return Response.json({ job_id: "j1", status: "completed", result_metadata: result });
        });
    });

    it("says where workflows run and that they push", () => {
        const { container } = render(<WorkflowsPanel projectId="p1" user={null} canRun checkoutBranch="main" />);
        expect(container.querySelector("p")?.textContent).toBe(
            "Workflows run on the checkout of main. The files they generate are committed there and pushed to the remote.",
        );
    });

    it("warns when a completed workflow could not push", async () => {
        result = { generated_commit: "abc1234def", warnings: ["Git sync warning: RuntimeError: Push failed: [rejected]"] };
        await runDesignOutputs();

        const alert = screen.getByRole("alert");
        expect(alert).toHaveTextContent("The generated files were not pushed");
        expect(alert).toHaveTextContent("They are in commit abc1234, only in Prism's copy of the repository.");
        expect(alert).toHaveTextContent("RuntimeError: Push failed: [rejected]");
        expect(alert).not.toHaveTextContent("Git sync warning");

        result = { generated_commit: "bbb", warnings: [] };
        fireEvent.click(screen.getByRole("button", { name: /3D Renders/ }));
        await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    });

    it("has Assets Portal read the new files after a run", async () => {
        const invalidate = vi.spyOn(serverState, "invalidateServerState");
        result = { generated_commit: "bbb", warnings: [] };
        await runDesignOutputs();
        await waitFor(() => expect(invalidate.mock.calls.map(([key]) => key)).toEqual([
            ["project", "p1", "output-provenance"],
            ["project", "p1", "branches"],
        ]));
        invalidate.mockRestore();
    });

    it("tells files that were not even committed", async () => {
        result = { generated_commit: "", warnings: ["Git sync warning: GitCommandError: index.lock exists"] };
        await runDesignOutputs();
        expect(screen.getByRole("alert")).toHaveTextContent("The generated files were not committed");
    });
});
