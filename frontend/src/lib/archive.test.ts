import { deflateRawSync } from "node:zlib";
import { expect, it } from "vitest";

import { zip } from "@/test/zip";
import { listZip, openZip } from "./archive";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

it("lists the files of a ZIP and unpacks the ones that are asked for", async () => {
    const entries = listZip(zip({ "board/": "", "board/a.kicad_pcb": "(kicad_pcb)", "board/readme.md": "hello" }));
    expect(entries.map(({ name, size }) => [name, size])).toEqual([["board/a.kicad_pcb", 11], ["board/readme.md", 5]]);
    expect(text(await entries[0].read())).toBe("(kicad_pcb)");
    // Read again, it does not count twice.
    expect(text(await entries[0].read())).toBe("(kicad_pcb)");
});

it("finds a file whatever the capitals of its name", async () => {
    const file = openZip(zip({ "3D/Model.xml": "<m/>" }));
    expect(text((await file("/3d/model.XML"))!)).toBe("<m/>");
    expect(await file("other")).toBeNull();
});

it("stops at the most files it may list", () => {
    expect(() => listZip(zip({ a: "1", b: "2", c: "3" }), 2)).toThrow("This ZIP has more than 2 files.");
});

it.each([
    ["not a ZIP", new TextEncoder().encode("plain text, long enough to look through")],
    ["cut short", zip({ a: "1".repeat(100) }).slice(40)],
])("says what is wrong with a file that is %s", (_name, bytes) => {
    expect(() => listZip(new Uint8Array(bytes))).toThrow("This is not a ZIP file, or it is not complete.");
});

it("stops unpacking a file that is made to fill the memory", async () => {
    const zeros = "\0".repeat(16 * 1024 * 1024);
    // The ZIP can say it is small.
    expect(zeros.length / deflateRawSync(zeros).length).toBeGreaterThan(200);
    const [bomb] = listZip(zip({ "bomb.kicad_pcb": zeros }));
    await expect(bomb.read()).rejects.toThrow("This file is too large to open here.");
});
