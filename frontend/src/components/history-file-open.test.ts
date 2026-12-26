import { expect, it } from "vitest";
import { historyFileOpenAction } from "./history-file-open";

it.each([
    ["docs/fab.PDF", "browser"],
    ["images/top.jpeg", "browser"],
    ["logo.svg", "browser"],
    ["bom/ibom.html", "browser"],
    ["report.htm", "browser"],
    ["top.kicad_sch", "visualizer"],
    ["docs/guide.md", "dialog"],
    ["bom.CSV", "dialog"],
    ["erc.rpt", "dialog"],
    ["sim/filter.cir", "dialog"],
    ["sim/ltspice.net", "dialog"],
    ["case.step", "none"],
    ["png", "none"],
])("opens %s in: %s", (name, action) => {
    expect(historyFileOpenAction(name)).toBe(action);
});

it("opens a schematic that is not part of the design over the page", () => {
    expect(historyFileOpenAction("filter.kicad_sch", true)).toBe("dialog");
    expect(historyFileOpenAction("filter.kicad_pcb", true)).toBe("visualizer");
});

it("opens a circuit of another program over the page", () => {
  expect(historyFileOpenAction("sim/amp.sch")).toBe("dialog");
  expect(historyFileOpenAction("sim/amp.asc")).toBe("dialog");
});
