import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { forgetServerState } from "@/lib/server-state";
import { BoardSwitcher } from "./board-switcher";

vi.mock("sonner", () => ({ toast: { info: vi.fn() } }));

const MAIN = { id: "p1", name: "Mainboard", folder: "boards/main", at_commit: true };
const PSU = { id: "p2", name: "Power supply", folder: "boards/psu", at_commit: true };
const FRONT = { id: "p3", name: "Front panel", folder: "", at_commit: false };

const answer = (boards: object[]) => {
    const read = vi.fn(async (input: RequestInfo | URL) => {
        void input;
        return new Response(JSON.stringify({ boards }), { headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", read);
    return read;
};

function Where() {
    const { pathname, search } = useLocation();
    return <output>{pathname + search}</output>;
}

const show = (url: string, revision: string | null = null) => render(
    <MemoryRouter initialEntries={[url]}>
        <h1><BoardSwitcher projectId="p1" name="Mainboard" revision={revision} /></h1>
        <Where />
    </MemoryRouter>,
);
const openMenu = async () => fireEvent.keyDown(await screen.findByRole("button", { name: "Mainboard" }), { key: "Enter" });
const item = (name: RegExp) => screen.getByRole("menuitem", { name });

afterEach(() => {
    forgetServerState(["project"]);
    vi.unstubAllGlobals();
    vi.mocked(toast.info).mockClear();
});

describe("BoardSwitcher", () => {
    it("is only the name when the repository has no other board to show", async () => {
        const read = answer([MAIN]);
        show("/project/p1");

        await vi.waitFor(() => expect(read).toHaveBeenCalled());
        expect(screen.getByRole("heading").textContent).toBe("Mainboard");
        expect(screen.queryByRole("button")).toBeNull();
    });

    it("keeps the section, view, branch and commit, and leaves the rest behind", async () => {
        const read = answer([MAIN, PSU]);
        show("/project/p1?section=visualizers&tab=pcb&branch=origin/dev&commit=abc&sel=R1", "abc");
        await openMenu();

        expect(String(read.mock.calls[0][0])).toBe("/api/projects/p1/siblings?commit=abc");
        expect(item(/Mainboard/).getAttribute("aria-current")).toBe("page");
        expect(item(/Power supply/).textContent).toContain("boards/psu");
        fireEvent.click(item(/Power supply/));
        expect(screen.getByRole("status").textContent)
            .toBe("/project/p2?section=visualizers&tab=pcb&branch=origin%2Fdev&commit=abc");
        expect(toast.info).not.toHaveBeenCalled();
    });

    it("opens the latest version of a board that is not in the commit, and says so", async () => {
        answer([MAIN, FRONT]);
        show("/project/p1?section=history&branch=main&commit=abc", "abc");
        await openMenu();

        expect(item(/Front panel/).textContent).toContain("Repository root · not in this revision, opens the latest");
        fireEvent.click(item(/Front panel/));
        expect(screen.getByRole("status").textContent).toBe("/project/p3?section=history");
        expect(toast.info).toHaveBeenCalledOnce();
    });
});
