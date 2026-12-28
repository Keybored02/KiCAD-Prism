import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { chooseOption } from "@/test/select";

import { ExportSchematics } from "./export-schematics";

const { error } = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error } }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { "Content-Type": "application/json" },
});
const PDF = "/api/projects/p1/schematic-plots/abc/file";
const fetched = vi.fn();
const opened = vi.fn();
let job: object;
let tab: { closed: boolean; close: () => void; document: Document; location: { replace: (url: string) => void } };

beforeEach(() => {
    job = { status: "completed" };
    tab = { closed: false, close: vi.fn(), document: document.implementation.createHTMLDocument(), location: { replace: vi.fn() } };
    fetched.mockImplementation(async (input: RequestInfo | URL) =>
        String(input).includes("/api/jobs/") ? json(job) : json({ plotId: "abc", jobId: "j1", status: "queued" }));
    vi.stubGlobal("fetch", fetched);
    vi.stubGlobal("open", opened.mockReturnValue(tab));
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

function openDialog(sheet: { projectPath: string; filename: string; page?: string } | null = { projectPath: "/a", filename: "adc.kicad_sch", page: "3" }) {
    render(<ExportSchematics projectId="p1" commit="c1" variant="Lab" sheet={sheet} />);
    fireEvent.click(screen.getByRole("button", { name: "Export schematics" }));
}
const runExport = () => fireEvent.click(screen.getByRole("button", { name: "Export" }));
const sent = () => JSON.parse(String(fetched.mock.calls[0]?.[1]?.body));

describe("ExportSchematics", () => {
    it("exports every sheet and opens the PDF when it is ready", async () => {
        openDialog();
        runExport();
        // The tab opens with the click, before the PDF is ready.
        expect(tab.document.body.textContent).toBe("Preparing the PDF…");
        await waitFor(() => expect(tab.location.replace).toHaveBeenCalledWith(PDF));
        expect(sent()).toEqual({
            revision: "c1", variant: "Lab", format: "pdf", theme: "default", blackAndWhite: false, background: false,
            drawingSheet: true, propertyPopups: true, sheetLinks: true, metadata: true,
        });
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("sends the open sheet and the options", async () => {
        openDialog();
        await chooseOption("Sheets", "This sheet (page 3)");
        await chooseOption("Theme", "KiCad Classic");
        fireEvent.click(screen.getByRole("checkbox", { name: "Background colour" }));
        fireEvent.click(screen.getByRole("checkbox", { name: "Links between sheets" }));
        fireEvent.click(screen.getByRole("checkbox", { name: "Frame and title block" }));
        runExport();
        await waitFor(() => expect(tab.location.replace).toHaveBeenCalled());
        expect(sent()).toMatchObject({ pages: ["3"], theme: "classic", background: true, sheetLinks: false, drawingSheet: false });
    });

    it("saves the other formats without a new tab, and shows only their options", async () => {
        const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
        openDialog();
        await chooseOption("Format", "SVG");
        expect(screen.queryByRole("checkbox", { name: "Property popups" })).toBeNull();
        await chooseOption("Output", "Black and white");
        expect(screen.queryByRole("checkbox", { name: "Background colour" })).toBeNull();
        expect(screen.getByRole("combobox", { name: "Theme" })).toBeDisabled();
        runExport();
        await waitFor(() => expect(clicked).toHaveBeenCalled());
        expect((clicked.mock.contexts[0] as HTMLAnchorElement).pathname).toBe(PDF);
        expect(opened).not.toHaveBeenCalled();
        expect(sent()).toMatchObject({ format: "svg", blackAndWhite: true });
        clicked.mockRestore();
    });

    it.each(["blocked", "closed"])("offers a link when the new tab is %s", async (state) => {
        if (state === "blocked") opened.mockReturnValue(null);
        tab.closed = true;
        openDialog();
        runExport();
        expect(await screen.findByRole("link", { name: "Open PDF" })).toHaveAttribute("href", PDF);
    });

    it("says why an export failed and stays open", async () => {
        job = { status: "failed", error_message: "This revision has no schematic" };
        openDialog(null);
        runExport();
        await waitFor(() => expect(error).toHaveBeenCalledWith("This revision has no schematic"));
        expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
        expect(tab.close).toHaveBeenCalled();
        expect(tab.location.replace).not.toHaveBeenCalled();
    });

    it("closes the tab when the export is cancelled", async () => {
        job = { status: "running" };
        openDialog();
        runExport();
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        await waitFor(() => expect(tab.close).toHaveBeenCalled());
        expect(error).not.toHaveBeenCalled();
    });
});
