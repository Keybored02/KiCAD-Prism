import { expect, it } from "vitest";

import { comparisonPlace, readVersions } from "./history-comparison-selection";

it("starts a comparison on the sheet or the board it was chosen from", () => {
    expect(comparisonPlace("hw/sheets/power.kicad_sch", "hw")).toEqual({ diff: "sch", documentPath: "sheets/power.kicad_sch" });
    expect(comparisonPlace("shared/power.kicad_sch", "hw")).toEqual({ diff: "sch", documentPath: "shared/power.kicad_sch" });
    expect(comparisonPlace("main.kicad_sch", "")).toEqual({ diff: "sch", documentPath: "main.kicad_sch" });
    expect(comparisonPlace("hw/main.kicad_pcb", "hw")).toEqual({ diff: "pcb" });
    expect(comparisonPlace("hw/notes.txt", "hw")).toEqual({});
    expect(comparisonPlace(undefined, "hw")).toEqual({});
});

it("reads the versions of a document from the address", () => {
    expect(readVersions(new URLSearchParams("file=a.md&versions=abc..def"))).toEqual(["abc", "def"]);
    for (const search of ["", "versions=", "versions=abc", "versions=abc.."]) expect(readVersions(new URLSearchParams(search))).toBeNull();
});
