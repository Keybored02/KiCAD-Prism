import { describe, expect, it } from "vitest";
import { historyFileOpenAction, visualizerFile, wayToOpen } from "./history-file-open";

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
    ["case.STEP", "dialog"],
    ["case.stp.gz", "dialog"],
    ["bracket.stl", "dialog"],
    ["R_0603.wrl", "dialog"],
    ["case.FCStd", "none"],
    ["logs.gz", "none"],
    ["png", "none"],
])("opens %s in: %s", (name, action) => {
    expect(historyFileOpenAction(name)).toBe(action);
});

it("opens a schematic that is not part of the design over the page", () => {
    expect(historyFileOpenAction("filter.kicad_sch", true)).toBe("dialog");
    expect(historyFileOpenAction("filter.kicad_pcb", true)).toBe("visualizer");
});

it("says which file the Visualizers show", () => {
    const project = "hw/v1.2.kicad_pro";
    expect(visualizerFile(project, "pcb")).toBe("hw/v1.2.kicad_pcb");
    expect(visualizerFile(project, "sch", "root.kicad_sch")).toBe("hw/v1.2.kicad_sch");
    expect(visualizerFile(project, "sch", "sheets/power.kicad_sch")).toBe("hw/sheets/power.kicad_sch");
    expect(visualizerFile(project, "sch", "../shared/power.kicad_sch")).toBe("shared/power.kicad_sch");
    expect(visualizerFile("main.kicad_pro", "sch", "power.kicad_sch")).toBe("power.kicad_sch");
});

describe("wayToOpen", () => {
  const project = "hw/main.kicad_pro";

  it("shows the project's own files in the Visualizers", () => {
    expect(wayToOpen("hw/main.kicad_pcb", project)).toEqual({ action: "visualizer", tab: "pcb" });
    expect(wayToOpen("hw/main.kicad_sch", project)).toEqual({ action: "visualizer", tab: "sch", page: "root.kicad_sch" });
    expect(wayToOpen("hw/sheets/power.kicad_sch", project)).toEqual({ action: "visualizer", tab: "sch", page: "sheets/power.kicad_sch" });
    expect(wayToOpen("hw/power.kicad_sch", null)).toEqual({ action: "visualizer", tab: "sch", page: "hw/power.kicad_sch" });
  });

  it("does not show another file in the place of the one asked", () => {
    expect(wayToOpen("hw/panel.kicad_pcb", project).action).toBe("download");
    expect(wayToOpen("hw/sim/filter.kicad_sch", project, true).action).toBe("dialog");
    expect(wayToOpen("hw/lib/part.kicad_mod", project).action).toBe("download");
    expect(wayToOpen("hw/main.kicad_pcb", undefined).action).toBe("download");
    expect(wayToOpen("hw/main.kicad_sch", undefined).action).toBe("dialog");
  });

  it("opens the other files as everywhere else", () => {
    expect(["a.md", "a.cir", "a.pdf", "a.step"].map((path) => wayToOpen(path, project).action))
      .toEqual(["dialog", "dialog", "browser", "dialog"]);
  });
});

it("opens a circuit of another program over the page", () => {
  expect(historyFileOpenAction("sim/amp.sch")).toBe("dialog");
  expect(historyFileOpenAction("sim/amp.asc")).toBe("dialog");
});
