import { File as NodeFile } from "node:buffer";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LocalPreviewProvider } from "@/features/local-preview/local-preview-provider";
import type { EcadViewer } from "@/lib/ecad-viewer";
import type { User, UserRole } from "@/types/auth";
import { LocalPreviewPage } from "./LocalPreviewPage";

const drawn = vi.hoisted(() => new Map<string, EcadViewer>());
vi.mock("@/components/ecad-viewer-host", () => ({
    EcadViewerHost: ({ viewer, sources, active }: { viewer: EcadViewer; sources: { filename: string }[]; active: boolean }) => {
        drawn.set(viewer.view, viewer);
        return <p>{`${active ? "shown" : "hidden"}: ${sources.map((source) => source.filename).join(" ")}`}</p>;
    },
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
    expect(screen.getByRole("button", { name: "Choose project" })).toBeTruthy();
});

/** jsdom's own refuses the files of Node, which are the ones that can be read here. */
class SentForm {
    entries: [string, unknown, string?][] = [];
    append(name: string, value: unknown, filename?: string) { this.entries.push([name, value, filename]); }
}

const PLACED = `(kicad_sch (version 20250114) (uuid "top") (lib_symbols (symbol "Device:R" (pin "1")) (symbol "Lib:Secret"))
    (symbol (lib_id "Device:R") (uuid "1") (property "Reference" "R42") (property "Value" "10k") (property "Footprint" "Res:R_0402") (property "Tolerance" "1%")))`;
const BOARD = `(kicad_pcb (version 20241229) (footprint "Lib:Secret" (property "Reference" "U1"))
    (footprint "Res:R_0402" (property "Reference" "R42") (model "\${KIPRJMOD}/3d/R_0402.step")))`;

/** Opens the design and selects R42 in the schematic. */
async function pickR42(role?: UserRole) {
    choose({ ...PROJECT, "secret.kicad_sch": PLACED, "secret.kicad_pcb": BOARD, "R_0402.STEP": "solid", "other.step": "secret" }, role);
    await screen.findByText("shown: secret.kicad_sch secret.kicad_pro");
    const element = Object.assign(document.createElement("div"), { replaceSources: () => Promise.resolve() });
    act(() => drawn.get("sch")!.attach(element as never));
    act(() => { element.dispatchEvent(new CustomEvent("ecad-viewer:selection", { detail: { sourceContext: "SCH", itemType: "symbol", reference: "R42", uuid: "1" } })); });
}

it("shows the selected part, without asking the server", async () => {
    await pickR42();
    expect(screen.getByRole("heading", { name: "R42" })).toBeTruthy();
    expect(screen.getByText("1%")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Propose part" })).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    expect(screen.queryByRole("heading", { name: "R42" })).toBeNull();
    expect(send).not.toHaveBeenCalled();
});

it("proposes one part to the library when told to, and sends nothing else of the design", async () => {
    send.mockResolvedValue(Response.json({ id: "import-1" }, { status: 202 }));
    vi.stubGlobal("FormData", SentForm);
    await pickR42();
    fireEvent.click(screen.getByRole("button", { name: "Propose part" }));
    expect((await screen.findByRole("link", { name: "Open" })).getAttribute("href")).toContain("session=import-1");
    expect(send).toHaveBeenCalledTimes(1);
    const [url, { body }] = send.mock.calls[0];
    expect(url).toBe("/api/catalog/import-sessions/local-part");
    const [[, part], ...files] = (body as SentForm).entries;
    expect(JSON.parse(part as string)).toEqual({
        reference: "R42", value: "10k", footprint: "Res:R_0402", symbol_lib_id: "Device:R",
        fields: { Reference: "R42", Value: "10k", Footprint: "Res:R_0402", Tolerance: "1%" },
        symbol: '(symbol "Device:R" (pin "1"))', symbol_version: "20250114",
        footprint_text: '(footprint "Res:R_0402" (property "Reference" "R42") (model "${KIPRJMOD}/3d/R_0402.step"))', footprint_version: "20241229",
    });
    expect(files.map(([name, , filename]) => [name, filename])).toEqual([["files", "R_0402.STEP"]]);
});

it("offers no proposal to a user who cannot write to the library", async () => {
    await pickR42("viewer");
    expect(screen.getByRole("heading", { name: "R42" })).toBeTruthy();
    expect(screen.queryByText("Library & sourcing")).toBeNull();
});
