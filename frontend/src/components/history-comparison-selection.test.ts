import { expect, it } from "vitest";

import { comparisonPlace } from "./history-comparison-selection";

it("starts a comparison on the sheet or the board it was chosen from", () => {
    expect(comparisonPlace("hw/sheets/power.kicad_sch", "hw")).toEqual({ diff: "sch", documentPath: "sheets/power.kicad_sch" });
    expect(comparisonPlace("shared/power.kicad_sch", "hw")).toEqual({ diff: "sch", documentPath: "shared/power.kicad_sch" });
    expect(comparisonPlace("main.kicad_sch", "")).toEqual({ diff: "sch", documentPath: "main.kicad_sch" });
    expect(comparisonPlace("hw/main.kicad_pcb", "hw")).toEqual({ diff: "pcb" });
    expect(comparisonPlace("hw/notes.txt", "hw")).toEqual({});
    expect(comparisonPlace(undefined, "hw")).toEqual({});
});
