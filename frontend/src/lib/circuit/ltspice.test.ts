import { expect, it } from "vitest";

import type { Drawing } from "./drawing";
import { ltspice } from "./ltspice";

const none = new Map<string, string>();
const texts = (drawing: Drawing) => drawing.shapes.flatMap((shape) => shape.kind === "text" ? [shape.lines.join("|")] : []);
const paths = (drawing: Drawing, role: string) =>
    drawing.shapes.flatMap((shape) => shape.kind === "path" && shape.role === role ? [shape.d] : []);
const draw = (lines: string, files = none) => ltspice.draw(`Version 4\nSHEET 1 880 680\n${lines}`, files);

it("knows its files", () => {
    expect(ltspice.matches("Version 4\r\nSHEET 1 880 680\r\n")).toBe(true);
    expect(ltspice.matches("Version 4.1\nSHEET 1 0 0\n")).toBe(true);
    expect(ltspice.matches("-----BEGIN PGP SIGNATURE-----")).toBe(false);
});

it("draws the parts of the library where the wires end, with their names, values and commands", () => {
    const drawing = draw(`WIRE 96 96 0 96
FLAG 96 176 0
FLAG 0 96 in
SYMBOL res 80 80 R0
SYMATTR InstName R1
SYMATTR Value 10k
TEXT 0 300 Left 2 !.tran 1m\\n.op
TEXT 0 400 Left 2 ;A note`);
    // The pins of the resistor are at (96, 96) and (96, 176).
    expect(paths(drawing, "pin")).toEqual(expect.arrayContaining(["M96 96L96 112", "M96 160L96 176"]));
    expect(texts(drawing)).toEqual([".tran 1m|.op", "A note", "R1", "10k", "in"]);
    expect(drawing.missing).toEqual([]);
});

it("turns a part, and then mirrors it", () => {
    // The pins of a switch: (0, 16), (0, 96), and (-48, 32) and (-48, 80) for its control.
    const drawing = draw("SYMBOL sw 0 0 M270");
    expect(paths(drawing, "pin")).toEqual(["M-16 0L-40 0", "M-72 0L-96 0"]);
    expect(drawing.box.y + drawing.box.height).toBeGreaterThan(48);
    expect(paths(draw("SYMBOL sw 0 0 R270"), "pin")).toEqual(["M16 0L40 0", "M72 0L96 0"]);
});

it("draws an amplifier the library has when its wires show which pins it has", () => {
    const wired = "WIRE -32 80 -100 80\nWIRE -32 48 -100 48\nWIRE 32 64 100 64\nSYMBOL Opamps\\\\LT1007 0 0 R0\nSYMATTR InstName U1";
    expect(draw(wired).missing).toEqual([]);
    expect(texts(draw(wired))).toEqual(["U1", "LT1007"]);
    expect(draw("SYMBOL Opamps\\\\LT1007 0 0 R0\nSYMATTR InstName U1").missing).toEqual(["Opamps/LT1007"]);
});

it("draws a symbol beside the circuit, with the names of its pins", () => {
    const symbol = `Version 4
SymbolType BLOCK
RECTANGLE Normal 64 32 -64 -32
WINDOW 0 0 -40 Bottom 2
WINDOW 3 0 40 Top 2
SYMATTR Value Mine
PIN -64 0 LEFT 8
PINATTR PinName IN
PIN 64 0 NONE 8
PINATTR PinName OUT`;
    const circuit = "SYMBOL parts\\\\My block 100 100 R0\nSYMATTR InstName X1";
    expect(ltspice.symbols(`Version 4\nSHEET 1 0 0\n${circuit}\nSYMBOL res 0 0 R0`)).toEqual(["parts/My block.asy"]);
    const drawing = draw(circuit, new Map([["parts/My block.asy", symbol]]));
    expect(paths(drawing, "part")).toEqual(["M164 132L36 132L36 68L164 68Z"]);
    expect(texts(drawing)).toEqual(["IN", "X1", "Mine"]);
});

it("moves and hides a name when the circuit says so", () => {
    const drawing = draw("SYMBOL cap 0 0 R90\nWINDOW 0 0 32 VBottom 2\nWINDOW 3 0 0 Left 0\nSYMATTR InstName C1\nSYMATTR Value 1u");
    expect(drawing.shapes.filter((shape) => shape.kind === "text")).toEqual([
        expect.objectContaining({ lines: ["C1"], x: -32, y: 0, upwards: false, align: "middle", edge: "bottom" }),
    ]);
});

it("puts the name of a net on the side where nothing is", () => {
    const label = (lines: string) => draw(lines).shapes.find((shape) => shape.kind === "text" && shape.role === "label");
    expect(label("WIRE 0 0 100 0\nFLAG 0 0 a")).toMatchObject({ align: "end" });
    expect(label("WIRE -100 0 0 0\nFLAG 0 0 a")).toMatchObject({ align: "start" });
    // On the upper pin of a source, with no wire.
    expect(label("SYMBOL voltage 0 0 R0\nFLAG 0 16 a")).toMatchObject({ align: "middle", edge: "bottom" });
});
