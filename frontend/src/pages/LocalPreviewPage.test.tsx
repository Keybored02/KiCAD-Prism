import { File as NodeFile } from "node:buffer";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LocalPreviewProvider } from "@/features/local-preview/local-preview-provider";
import type { User, UserRole } from "@/types/auth";
import { LocalPreviewPage } from "./LocalPreviewPage";

vi.mock("@/components/ecad-viewer-host", () => ({
    EcadViewerHost: ({ sources, active }: { sources: { filename: string }[]; active: boolean }) =>
        <p>{`${active ? "shown" : "hidden"}: ${sources.map((source) => source.filename).join(" ")}`}</p>,
}));
vi.mock("@/components/ecad-viewer-controls", () => ({ EcadViewerControls: () => null }));

const send = vi.fn();
beforeEach(() => {
    vi.stubGlobal("fetch", send);
    vi.stubGlobal("XMLHttpRequest", send);
    vi.stubGlobal("WebSocket", send);
    window.localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const PROJECT = {
    "secret.kicad_pro": "{}", "secret.kicad_sch": "(kicad_sch)", "secret.kicad_pcb": "(kicad_pcb)", "notes.html": "<script>alert(1)</script>",
};

function choose(files: Record<string, string>, role: UserRole = "admin") {
    const user = { name: "Ada", email: "ada@example.com", role } as User;
    render(
        <MemoryRouter initialEntries={["/preview"]}>
            <LocalPreviewProvider>
                <Routes><Route path="/preview" element={<LocalPreviewPage user={user} />} /><Route path="/" element={<p>Workspace</p>} /></Routes>
            </LocalPreviewProvider>
        </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Project files"), {
        target: { files: Object.entries(files).map(([name, content]) => new NodeFile([content], name)) },
    });
}

it("shows a project from this computer and sends and keeps nothing", async () => {
    choose(PROJECT);
    expect(await screen.findByText("shown: secret.kicad_sch secret.kicad_pro")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "PCB" }));
    expect(await screen.findByText("shown: secret.kicad_pcb secret.kicad_pro")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    // Listed, never shown.
    expect(screen.getByText("notes.html")).toBeTruthy();
    expect(document.querySelector("script, iframe")).toBeNull();

    expect(send).not.toHaveBeenCalled();
    expect(JSON.stringify([{ ...window.localStorage }, { ...window.sessionStorage }, window.location.href, document.title])).not.toContain("secret");
});

it("asks Supply about the parts only when told to, and sends nothing else about the design", async () => {
    send.mockResolvedValue(Response.json({ detail: "Supply is busy" }, { status: 503 }));
    choose({ ...PROJECT, "secret.kicad_sch": '(kicad_sch (title_block (title "secret")) (symbol (uuid "1") (property "Reference" "R42") (property "Value" "10k") (property "Manufacturer" "Acme") (property "MPN" "R-10K")))' });
    fireEvent.click(await screen.findByRole("button", { name: "BOM" }));
    expect(await screen.findByText("R-10K")).toBeTruthy();
    expect(send).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Check 1 distinct part" }));
    expect(await screen.findByText("Supply is busy")).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
    const [url, { body }] = send.mock.calls[0];
    expect(url).toBe("/api/supply/bom/lookup");
    expect(JSON.parse(body)).toEqual({ lines: [{ key: "acme | r10k", manufacturer: "Acme", mpn: "R-10K", quantity: 1 }], build_quantity: 1, attrition_percent: 0 });
});

it("has no BOM for a user who cannot open Supply", async () => {
    choose(PROJECT, "viewer");
    await screen.findByText("shown: secret.kicad_sch secret.kicad_pro");
    expect(screen.queryByRole("button", { name: "BOM" })).toBeNull();
});

it("forgets the files when they are closed", async () => {
    choose(PROJECT);
    fireEvent.click(await screen.findByRole("button", { name: "Close files" }));
    expect(screen.getByText("Drop a KiCad project here")).toBeTruthy();
    expect(screen.queryByText(/secret/)).toBeNull();
});

it("lists the files when there is no KiCad design among them", async () => {
    choose({ "old.sch": "EESchema", "old.pro": "" });
    expect((await screen.findByRole("alert")).textContent).toBe("No schematic or board from KiCad 6 or later in these files.");
    expect(screen.getByText("old.sch")).toBeTruthy();
});

it("says why the files cannot be opened, and lets the user choose again", async () => {
    choose({ "broken.zip": "not a zip file at all, only text" });
    expect((await screen.findByRole("alert")).textContent).toBe("This is not a ZIP file, or it is not complete.");
    expect(screen.getByRole("button", { name: "Choose folder" })).toBeTruthy();
});
