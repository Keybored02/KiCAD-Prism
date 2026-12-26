import { afterEach, expect, it, vi } from "vitest";

import { readSchematicFile } from "./schematic-file";

afterEach(() => vi.unstubAllGlobals());

const sheet = (...names: string[]) =>
    `(kicad_sch\n${names.map((name) => `(property "Sheetfile" "${name}" (at 0 0 0))`).join("\n")})`;

function serve(files: Record<string, string>) {
    const fetch = vi.fn(async (url: string) =>
        url in files ? new Response(files[url]) : Response.json({ detail: "File not found" }, { status: 404 }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
}

const open = (path: string) => readSchematicFile(path, (file) => `/${file}`, new AbortController().signal);

it("reads a schematic with its project file and the sheets below it, each once", async () => {
    const fetch = serve({
        "/sim/filter.kicad_sch": sheet("stages/one.kicad_sch", "stages/two.kicad_sch"),
        "/sim/filter.kicad_pro": "{}",
        "/sim/stages/one.kicad_sch": sheet("two.kicad_sch", "../filter.kicad_sch"),
        "/sim/stages/two.kicad_sch": sheet(),
    });
    const { sources, missing } = await open("sim/filter.kicad_sch");
    expect(sources.map((source) => source.filename)).toEqual([
        "filter.kicad_sch", "filter.kicad_pro", "stages/one.kicad_sch", "stages/two.kicad_sch",
    ]);
    expect(missing).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(4);
});

it("draws what it has when the project file or a sheet is missing", async () => {
    serve({ "/filter.kicad_sch": sheet("gone.kicad_sch") });
    const { sources, missing } = await open("filter.kicad_sch");
    expect(sources).toHaveLength(1);
    expect(missing).toEqual(["gone.kicad_sch"]);
});

it.each([
    ["a missing file", {}, "File not found"],
    ["another kind of file", { "/filter.kicad_sch": "EESchema Schematic File Version 4" }, /not a KiCad schematic/],
])("says why %s cannot be shown", async (_name, files, message) => {
    serve(files as Record<string, string>);
    await expect(open("filter.kicad_sch")).rejects.toThrow(message);
});
