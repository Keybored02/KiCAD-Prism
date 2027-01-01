import { expect, it } from "vitest";

import type { Drawing } from "./drawing";
import { gschem } from "./gschem";

const none = new Map<string, string>();
const texts = (drawing: Drawing) => drawing.shapes.flatMap((shape) => shape.kind === "text" ? [shape.lines.join("|")] : []);
const paths = (drawing: Drawing, role: string) =>
    drawing.shapes.flatMap((shape) => shape.kind === "path" && shape.role === role ? [shape.d] : []);
const dots = (drawing: Drawing) =>
    drawing.shapes.filter((shape) => shape.kind === "path" && shape.role === "wire" && shape.filled).length;

const DIVIDER = `v 20200319 2
C 1000 1000 1 90 0 resistor-1.sym
{
T 700 1500 5 10 1 1 0 0 1
refdes=R1
T 700 1300 5 10 0 1 0 0 1
footprint=0402
T 700 1100 5 10 1 0 0 0 1
value=10k
}
N 900 1900 900 2500 4
{
T 950 2300 5 10 1 1 0 0 1
netname=in
}
N 900 1000 900 700 4
N 900 1000 1500 1000 4
C 800 400 1 0 0 gnd-1.sym
T 0 3000 9 20 1 0 0 0 2
A divider,
in two lines
`;

it("knows its files from the others that end in .sch", () => {
    expect(gschem.matches(DIVIDER)).toBe(true);
    expect(gschem.matches("v {xschem version=3.4.5 file_version=1.2\n}")).toBe(false);
    expect(gschem.matches("EESchema Schematic File Version 4")).toBe(false);
});

it("draws the wires, the parts of the library between them, and the attributes that are shown", () => {
    const drawing = gschem.draw(DIVIDER, none);
    // Y goes up in the file.
    expect(paths(drawing, "wire")).toContain("M900 -1900L900 -2500");
    expect(paths(drawing, "pin")).toEqual(expect.arrayContaining(["M900 -1000L900 -1180", "M900 -700L900 -560"]));
    expect(texts(drawing)).toEqual(["R1", "value=10k", "in", "A divider,|in two lines"]);
    expect(drawing.missing).toEqual([]);
    expect(dots(drawing)).toBe(0);
});

it("draws a symbol of the project instead of the library's, turned and mirrored as the circuit says", () => {
    const symbol = `v 20200319 2
P 0 0 100 0 1 0 0
{
T 50 50 5 8 1 1 0 0 1
pinnumber=7
}
L 100 0 300 200 3 0 0 0 -1 -1
T 100 300 9 8 1 0 0 0 1
mine
T 0 0 8 10 1 1 0 0 1
refdes=R?
`;
    const circuit = "v 20200319 2\nC 1000 0 1 90 1 resistor-1.sym\n";
    expect(gschem.symbols(circuit)).toEqual(["resistor-1.sym"]);
    const drawing = gschem.draw(circuit, new Map([["resistor-1.sym", symbol]]));
    expect(paths(drawing, "part")).toEqual(["M1000 100L800 300"]);
    expect(texts(drawing)).toEqual(["7", "mine"]);
});

it("draws a symbol that is in the circuit itself", () => {
    const circuit = "v 20200319 2\nC 0 0 1 0 0 EMBEDDEDbox.sym\n[\nB 0 0 400 200 3 0 0 0 -1 -1 0 -1 -1 -1 -1 -1\n]\n";
    expect(gschem.symbols(circuit)).toEqual([]);
    expect(paths(gschem.draw(circuit, none), "part")).toEqual(["M0 0L400 0L400 -200L0 -200Z"]);
});

it("shows a symbol it does not have as a box that the wires around it reach", () => {
    const drawing = gschem.draw("v 20200319 2\nC 0 0 1 0 0 mystery.sym\nN 0 600 -500 600 4\nN 900 0 1500 0 4\n", none);
    expect(drawing.missing).toEqual(["mystery.sym"]);
    expect(texts(drawing)).toEqual(["mystery"]);
    expect(drawing.shapes).toContainEqual({ kind: "path", d: "M0 -600L900 -600L900 0L0 0Z", role: "note", dashed: true });
});

it("marks where a wire ends on another", () => {
    expect(dots(gschem.draw("v 20200319 2\nN 0 0 1000 0 4\nN 500 0 500 500 4\n", none))).toBe(1);
});

it("draws paths, arcs and the text size of the file", () => {
    const drawing = gschem.draw(`v 20200319 2
H 3 0 0 0 -1 -1 1 -1 -1 -1 -1 -1 3
M 100,100 L 200,100
C 200,200 100,200 100,100
z
A 0 0 100 0 90 3 0 0 0 -1 -1
T 0 0 9 10 1 0 90 4 1
up
`, none);
    expect(drawing.shapes[0]).toEqual({ kind: "path", d: "M100 -100L200 -100C200 -200 100 -200 100 -100Z", role: "note", filled: true });
    expect(drawing.shapes[1]).toMatchObject({ d: expect.stringMatching(/^M100 0L.*L0 -100$/) });
    expect(drawing.shapes[2]).toMatchObject({ lines: ["up"], upwards: true, align: "middle", edge: "middle", size: 180 });
});
