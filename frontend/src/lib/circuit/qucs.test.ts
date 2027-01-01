import { expect, it } from "vitest";

import type { Drawing } from "./drawing";
import { qucs } from "./qucs";

const none = new Map<string, string>();
const texts = (drawing: Drawing) => drawing.shapes.flatMap((shape) => shape.kind === "text" ? [shape.lines.join("|")] : []);
const paths = (drawing: Drawing, role: string) =>
    drawing.shapes.flatMap((shape) => shape.kind === "path" && shape.role === role ? [shape.d] : []);
const file = (parts: Record<string, string>) =>
    `<Qucs Schematic 24.4.0>\n${Object.entries(parts).map(([name, lines]) => `<${name}>\n${lines}\n</${name}>`).join("\n")}\n`;

it("knows its files", () => {
    expect(qucs.matches("<Qucs Schematic 0.0.19>\n")).toBe(true);
    expect(qucs.matches("<Qucs Library 0.0.19 \"x\">\n")).toBe(false);
});

it("draws parts turned against the clock, wires and their names, and only the values that are shown", () => {
    const drawing = qucs.draw(file({
        Components: '<Vdc V1 1 100 200 18 -26 0 1 "5 V" 1>\n<R R1 1 200 100 -26 15 0 0 "1k" 1 "26.85" 0>\n<GND * 1 100 230 0 0 0 0>',
        Wires: '<100 100 100 170 "in" 120 90 20 "">\n<100 100 170 100 "" 0 0 0 "">',
    }), none);
    // The positive pin of the source is on top.
    expect(paths(drawing, "pin")).toEqual(expect.arrayContaining(["M100 170L100 184.4", "M170 100L182 100"]));
    expect(paths(drawing, "wire")).toEqual(["M100 100L100 170", "M100 100L170 100"]);
    expect(texts(drawing)).toEqual(["in", "V1|5 V", "R1|1k"]);
});

it("draws a transistor with the polarity of its value", () => {
    const mosfet = (type: string) => qucs.draw(file({ Components: `<_MOSFET T1 1 0 0 0 0 0 0 "${type}" 0>` }), none).shapes;
    expect(mosfet("nfet")).not.toEqual(mosfet("pfet"));
});

it("draws a subcircuit with the symbol in its own schematic", () => {
    const circuit = file({ Components: '<Sub X1 1 100 100 20 20 0 0 "amp.sch" 0>\n<EDD D1 1 300 100 0 0 0 0 "explicit" 0>' });
    expect(qucs.symbols(circuit)).toEqual(["amp.sch"]);
    const symbol = file({ Symbol: '<.ID 0 0 SUB>\n<Line -20 0 40 10 #000080 2 1>\n<.PortSym -20 0 1 0>' });
    const drawing = qucs.draw(circuit, new Map([["amp.sch", symbol]]));
    expect(paths(drawing, "part")).toEqual(["M80 100L120 110"]);
    expect(drawing.missing).toEqual(["EDD"]);
    expect(qucs.draw(circuit, none).missing).toEqual(["amp.sch", "EDD"]);
});

it("writes simulations and notes, and shows what a graph plots", () => {
    const drawing = qucs.draw(file({
        Components: '<.TR TR1 1 0 0 0 50 0 0 "lin" 0 "1 ms" 1>\n<Eqn Eqn1 1 0 0 0 100 0 0 "a=1\\nb=2" 1>',
        Diagrams: '<Rect 300 200 200 100 3 #c0c0c0 1 00 1 0 1 1 "" "">\n<"tran.v(out)" #0000ff 0 3 0 0 0>\n</Rect>',
        Paintings: '<Text 10 20 12 #000000 0 "Uses "B" sources\\nand more">\n<Rectangle 0 0 50 40 #000000 1 1 #c0c0c0 1 0>',
    }), none);
    expect(texts(drawing)).toEqual([
        "TR1|Transient simulation|1 ms", "Eqn1|Equation|a=1|b=2", "Graph|tran.v(out)", 'Uses "B" sources|and more',
    ]);
    expect(paths(drawing, "note")).toEqual(["M300 100L500 100L500 200L300 200Z", "M0 0L50 0L50 40L0 40Z"]);
});
