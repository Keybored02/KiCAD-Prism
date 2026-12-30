import { expect, it } from "vitest";

import { bomOf, partsIn } from "./local-bom";

const symbol = (uuid: string, fields: Record<string, string>, more = "") =>
    `(symbol (lib_id "Device:R") (uuid "${uuid}") ${Object.entries(fields).map(([name, value]) => `(property "${name}" "${value}" (at 0 0 0))`).join(" ")} ${more})`;
const used = (...uses: [string, string][]) =>
    `(instances (project "a" ${uses.map(([path, reference]) => `(path "${path}" (reference "${reference}") (unit 1))`).join(" ")}))`;
const sheet = (uuid: string, file: string, more = "") => `(sheet (uuid "${uuid}") ${more} (property "Sheetname" "x") (property "Sheetfile" "${file}"))`;
const sources = (files: Record<string, string>) => Object.entries(files).map(([filename, content]) => ({ filename, content: `(kicad_sch ${content})` }));
const references = (files: Record<string, string>) => partsIn(sources(files)).map((part) => part.reference);

it("counts a sheet once for each use, with the references of that use", () => {
    expect(references({
        "a.kicad_sch": `(uuid "top") ${sheet("s1", "sub/ch.kicad_sch")} ${sheet("s2", "sub/ch.kicad_sch")}`,
        "sub/ch.kicad_sch": `${symbol("r", { Reference: "R1" }, used(["/top/s1", "R1"], ["/top/s2", "R2"], ["/other/s1", "R9"]))} ${sheet("d", "deep.kicad_sch")}`,
        "sub/deep.kicad_sch": symbol("c", { Reference: "C1" }, used(["/top/s1/d", "C1"], ["/top/s2/d", "C2"])),
    })).toEqual(["R1", "C1", "R2", "C2"]);
});

it("leaves out power symbols, parts not fitted or not in the BOM, and the other units of a part", () => {
    expect(references({ "a.kicad_sch": [
        '(uuid "top") (lib_symbols (symbol "Device:R" (property "Reference" "R")))',
        symbol("1", { Reference: "#PWR01" }), symbol("2", { Reference: "R1" }, "(dnp yes)"), symbol("3", { Reference: "R2" }, "(in_bom no)"),
        symbol("4", { Reference: "U1" }), symbol("5", { Reference: "U1" }), symbol("6", { Reference: "R?" }), symbol("7", { Reference: "R?" }),
        sheet("s", "off.kicad_sch", "(dnp yes)"),
    ].join(" "), "off.kicad_sch": symbol("8", { Reference: "R8" }) })).toEqual(["U1", "R?", "R?"]);
});

it("reads the references of KiCad 6, and stops at a sheet inside itself", () => {
    expect(references({
        "a.kicad_sch": `(uuid top) ${sheet("s1", "b.kicad_sch").replace("Sheetfile", "Sheet file")} (symbol_instances (path "/s1/r" (reference "R7") (unit 1)))`,
        "b.kicad_sch": `${symbol("r", { Reference: "R1" })} ${sheet("again", "b.kicad_sch")}`,
    })).toEqual(["R7"]);
});

it("adds the same part up, however its symbols name the fields", () => {
    const { lines, skipped } = bomOf(sources({ "a.kicad_sch": [
        symbol("1", { Reference: "R1", Manufacturer: "Acme", MPN: "R-10K" }),
        symbol("2", { Reference: "R2", Mfr: "ACME", "Manufacturer Part Number": "R-10K" }),
        symbol("3", { Reference: "C1", MPN: "~", LCSC: "C7950" }),
        symbol("4", { Reference: "J1", Value: "Conn \\\"2x5\\\" (THT)" }),
    ].join(" ") }));
    expect(lines).toEqual([
        { key: "acme | r10k", manufacturer: "Acme", mpn: "R-10K", quantity: 2, references: [] },
        { key: "lcsc | c7950", manufacturer: "", mpn: "", lcsc: "C7950", quantity: 1, references: [] },
    ]);
    expect(skipped).toBe(1);
});
