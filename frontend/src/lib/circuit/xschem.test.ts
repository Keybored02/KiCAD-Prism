import { expect, it } from "vitest";

import type { Drawing } from "./drawing";
import { xschem } from "./xschem";

const none = new Map<string, string>();
const texts = (drawing: Drawing) => drawing.shapes.flatMap((shape) => shape.kind === "text" ? [shape.lines.join("|")] : []);
const paths = (drawing: Drawing, role: string) =>
    drawing.shapes.flatMap((shape) => shape.kind === "path" && shape.role === role ? [shape.d] : []);
const draw = (lines: string, files = none) => xschem.draw(`v {xschem version=3.4.5 file_version=1.2\n}\nG {}\nK {}\n${lines}`, files);

it("knows its files", () => {
    expect(xschem.matches("v {xschem version=3.4.5 file_version=1.2\n}\n")).toBe(true);
    expect(xschem.matches("v 20200319 2\n")).toBe(false);
});

it("draws the parts of the library with their names and values, and the names of nets", () => {
    const drawing = draw(`N 0 -100 0 -30 {lab=IN}
C {devices/res.sym} 0 0 0 0 {name=R1
value=1k
footprint=1206}
C {devices/gnd.sym} 0 30 0 0 {name=l1 lab=GND}
C {devices/lab_pin.sym} 0 -100 0 0 {name=l2 lab=IN}
C {devices/title.sym} 0 200 0 0 {name=l3 author="Someone"}`);
    expect(paths(drawing, "wire")).toEqual(["M0 -100L0 -30"]);
    expect(paths(drawing, "pin")).toEqual(expect.arrayContaining(["M0 -30L0 -18", "M0 30L0 37"]));
    expect(texts(drawing)).toEqual(["R1|1k", "IN"]);
    expect(drawing.missing).toEqual([]);
});

it("mirrors a part, and then turns it", () => {
    // The gate of a transistor is at (-20, 0): mirrored it is at (20, 0), and turned at (0, 20).
    expect(paths(draw("C {nmos4.sym} 0 0 1 1 {name=M1}"), "pin")).toEqual(["M0 20L0 0.4"]);
});

it("shows the commands for the simulator, with the quotes and braces in them", () => {
    const drawing = draw('C {code_shown.sym} 0 0 0 0 {name=RUN only_toplevel=false value="\n.param x=\\\\\\{1\\\\\\}\n.print \\\\"out\\\\"\n"}');
    expect(texts(drawing)[0]).toMatch(/^RUN\|\.param x=.*\|\.print .*out/);
});

it("draws a symbol beside the circuit, with the values of the part in its texts", () => {
    const symbol = `v {xschem version=3.4.5 file_version=1.2}
K {type=subcircuit
template="name=x1 gain=10"}
L 4 -20 0 20 0 {}
B 5 -22.5 -2.5 -17.5 2.5 {name=in dir=in}
T {@name} 0 -20 0 0 0.2 0.2 {}
T {gain @gain} 0 20 0 0 0.2 0.2 {}
T {@#0:net_name} 0 40 0 0 0.2 0.2 {}`;
    const circuit = "C {amp.sym} 100 0 0 0 {name=x7}\nC {$LIB/other.sym} 0 0 0 0 {name=x8}\nC {res.sym} 0 0 0 0 {name=R1}";
    expect(xschem.symbols(circuit)).toEqual(["amp.sym"]);
    const drawing = draw(circuit, new Map([["amp.sym", symbol]]));
    expect(paths(drawing, "part")).toContain("M80 0L120 0");
    expect(texts(drawing)).toEqual(["x7", "gain 10", "R1", "x8|other"]);
    expect(drawing.missing).toEqual(["$LIB/other.sym"]);
});

it("draws lines, notes and the frame of a graph", () => {
    const drawing = draw('L 4 0 0 10 0 {}\nP 4 3 0 0 10 10 20 0 {fill=true}\nB 2 0 100 200 200 {flags=graph\nnode="out"}\nT {A \\{note\\}} 0 0 0 0 0.4 0.4 {hcenter=true}');
    expect(paths(drawing, "note")).toEqual(["M0 0L10 0", "M0 0L10 10L20 0", "M0 100L200 100L200 200L0 200Z"]);
    expect(texts(drawing)).toEqual(["Graph", "A {note}"]);
});
