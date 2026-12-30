import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { FileDialog } from "./file-dialog";

const host = vi.hoisted(() => ({ sources: vi.fn() }));
vi.mock("./ecad-viewer-host", () => ({
    EcadViewerHost: ({ sources }: { sources: { filename: string }[] }) => {
        host.sources(sources.map((source) => source.filename));
        return <div>drawing</div>;
    },
}));
vi.mock("./ecad-viewer-controls", () => ({ EcadViewerControls: () => <div>pages</div> }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

function show(files: Record<string, string>) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
        url in files ? new Response(files[url]) : Response.json({ detail: "File not found" }, { status: 404 })));
    render(<FileDialog path="sim/filter.kicad_sch" fileUrl={(path) => `/${path}`} onClose={vi.fn()} />);
}

it("draws a schematic, without a page list when it has one page", async () => {
    show({ "/sim/filter.kicad_sch": "(kicad_sch)", "/sim/filter.kicad_pro": "{}" });
    expect(await screen.findByText("drawing")).toBeTruthy();
    expect(host.sources).toHaveBeenLastCalledWith(["filter.kicad_sch", "filter.kicad_pro"]);
    expect(screen.queryByText("pages")).toBeNull();
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
});

it("lists the pages of a schematic with sheets, and the sheets it did not find", async () => {
    show({
        "/sim/filter.kicad_sch": '(kicad_sch (property "Sheetfile" "a.kicad_sch") (property "Sheetfile" "b.kicad_sch"))',
        "/sim/a.kicad_sch": "(kicad_sch)",
    });
    expect(await screen.findByText("pages")).toBeTruthy();
    expect(screen.getByText("Sheets not found: b.kicad_sch")).toBeTruthy();
});

it("says why a schematic cannot be opened", async () => {
    show({});
    expect((await screen.findByRole("alert")).textContent).toBe("File not found");
});
