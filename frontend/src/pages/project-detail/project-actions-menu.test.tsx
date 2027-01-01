import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { forgetServerState } from "@/lib/server-state";
import { ProjectActionsMenu } from "./project-actions-menu";

const answer = (body: object) => {
    const read = vi.fn(async (input: RequestInfo | URL) => {
        void input;
        return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", read);
    return read;
};

const openMenu = (revision: string | null = null) => {
    render(<ProjectActionsMenu projectId="p1" revision={revision} commit={null} canDownload={false} canManage={false} checks={{ projectId: "p1", commit: null, enabled: true, isAdmin: false, onEnabledChange: () => undefined }} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Project actions" }), { key: "Enter" });
};

afterEach(() => {
    forgetServerState(["project"]);
    vi.unstubAllGlobals();
});

describe("ProjectActionsMenu", () => {
    it("opens the project's folder on its Git server at the revision on screen", async () => {
        const read = answer({ url: "https://github.com/o/r/tree/abc/boards", server: "GitHub", commit: "abc", folder: "boards" });
        openMenu("feature/a&b");

        const item = await screen.findByRole("menuitem", { name: "Open on GitHub" });
        expect(item.getAttribute("href")).toBe("https://github.com/o/r/tree/abc/boards");
        expect(item.getAttribute("target")).toBe("_blank");
        expect(String(read.mock.calls[0][0])).toBe("/api/projects/p1/repository-folder?ref=feature%2Fa%26b");
    });

    it("does not name a server Prism does not know", async () => {
        answer({ url: "https://git.acme.test/o/r", server: null, commit: "abc", folder: "boards" });
        openMenu();

        const item = await screen.findByRole("menuitem", { name: "Open Repository" });
        expect(item.getAttribute("href")).toBe("https://git.acme.test/o/r");
    });

    it("has no entry when there is no page to open", async () => {
        const read = answer({ url: null, server: null, commit: null, folder: "" });
        openMenu();

        await vi.waitFor(() => expect(read).toHaveBeenCalled());
        expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Open in KiCad"]);
    });
});
