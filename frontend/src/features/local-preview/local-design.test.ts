import { expect, it } from "vitest";

import { findDesigns, readLocalBoard, readLocalSchematic } from "./local-design";
import type { LocalFiles } from "./local-files";

const opened = (files: Record<string, string>): LocalFiles => ({
    name: "design",
    files: Object.entries(files).map(([path, content]) => ({ path, size: content.length, read: async () => new Blob([content]) })),
});
const sheet = (...names: string[]) => `(kicad_sch ${names.map((name) => `(property "Sheetfile" "${name}")`).join(" ")})`;
const found = async (files: Record<string, string>) => (await findDesigns(opened(files))).map((design) => design.path);

it("lists projects first, the outermost first, and boards without a project", async () => {
    expect(await found({
        "p/sub/b.kicad_pro": "{}", "p/sub/b.kicad_pcb": "",
        "p/a.kicad_pro": "{}", "p/a.kicad_sch": sheet("power.kicad_sch"), "p/power.kicad_sch": sheet(),
        "p/panel.kicad_pcb": "", "p/lib.kicad_pro": "{}", "p/readme.md": "",
    })).toEqual(["p/a", "p/sub/b", "p/panel"]);
});

it("leaves out the sheets of a schematic that came without its project", async () => {
    expect(await found({ "top.kicad_sch": sheet("sheets/One.kicad_sch"), "sheets/one.kicad_sch": sheet() })).toEqual(["top"]);
});

it("reads a schematic with its settings, drawing sheet and sheets, and names the ones it lacks", async () => {
    const files = opened({
        "hw/a.kicad_pro": JSON.stringify({ schematic: { page_layout_descr_file: "${KIPRJMOD}/frames/a3.kicad_wks" } }),
        "hw/a.kicad_sch": sheet("Sheets/x.kicad_sch", "../shared/y.kicad_sch", "gone.kicad_sch"),
        "hw/sheets/x.kicad_sch": sheet(), "shared/y.kicad_sch": sheet(), "hw/frames/a3.kicad_wks": "(kicad_wks)",
        "hw/a.kicad_pcb": "(kicad_pcb)",
    });
    const [design] = await findDesigns(files);
    const { sources, missing } = await readLocalSchematic(files, design);
    expect(sources.map((source) => source.filename)).toEqual([
        "a.kicad_sch", "a.kicad_pro", "frames/a3.kicad_wks", "Sheets/x.kicad_sch", "../shared/y.kicad_sch",
    ]);
    expect(missing).toEqual(["gone.kicad_sch"]);
    expect((await readLocalBoard(files, design)).map((source) => source.filename)).toEqual(["a.kicad_pcb", "a.kicad_pro", "frames/a3.kicad_wks"]);
});

it.each([
    ["version https://git-lfs.github.com/spec/v1\noid sha256:0", /Git LFS pointer/],
    ["PCBNEW-BOARD Version 1", "a.kicad_pcb is not a file from KiCad 6 or later."],
])("says why a board cannot be shown", async (content, message) => {
    const files = opened({ "a.kicad_pcb": content });
    await expect(readLocalBoard(files, (await findDesigns(files))[0])).rejects.toThrow(message);
});

it("says so when a file changed after it was chosen", async () => {
    const files = opened({ "a.kicad_pcb": "" });
    files.files[0].read = async () => { throw new DOMException("", "NotReadableError"); };
    await expect(readLocalBoard(files, (await findDesigns(files))[0])).rejects.toThrow("a.kicad_pcb changed or moved. Open the files again.");
});
