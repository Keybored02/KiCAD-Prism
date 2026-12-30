/** Schematics of Qucs and Qucs-S, with Y going down. */

import { Connections } from "./connections";
import { chain, Pen, scale, translate, turn, type Point, type Role } from "./drawing";
import type { CircuitFormat } from "./formats";
import { placePart, type Part, type TwoPinPart } from "./parts";

const LINE_HEIGHT = 15;

interface Component {
    type: string;
    name: string;
    at: Point;
    text: Point;
    mirrored: boolean;
    turns: number;
    values: Array<{ value: string; shown: boolean }>;
}

const unescape = (text: string) => text.replace(/\\n/g, "\n").replace(/\\(["\\])/g, "$1");

/** The lines of each part of the file, such as `Components`, without their angle brackets. */
function sections(content: string): Map<string, string[]> {
    const found = new Map<string, string[]>();
    let lines: string[] = [];
    for (const line of content.split(/\r?\n/).map((text) => text.trim())) {
        const heading = /^<(\/?)([A-Z][a-z]+)>$/.exec(line);
        if (heading && !heading[1]) found.set(heading[2], lines = []);
        else if (!heading && line) lines.push(line);
    }
    return found;
}

function readComponent(line: string): Component | null {
    const match = /^<(\S+) (\S+) (-?\d+) (-?\d+) (-?\d+) (-?\d+) (-?\d+) (\d) (\d)(.*)>$/.exec(line);
    if (!match) return null;
    const [, type, name, , x, y, textX, textY, mirrored, turns, values] = match;
    return {
        type, name, at: [Number(x), Number(y)], text: [Number(x) + Number(textX), Number(y) + Number(textY)],
        mirrored: mirrored === "1", turns: Number(turns),
        values: [...values.matchAll(/ "(.*?)" ([01])(?= |$)/g)].map((value) => ({ value: unescape(value[1]), shown: value[2] === "1" })),
    };
}

const flat = (kind: TwoPinPart): Part => ({ kind, pins: [[-30, 0], [30, 0]] });
/** Qucs draws sources with their positive pin on the right. */
const source = (kind: TwoPinPart): Part => ({ kind, pins: [[30, 0], [-30, 0]] });
const controlled = (kind: TwoPinPart): Part => ({ kind, pins: [[30, -30], [30, 30]], control: [[-30, -30], [-30, 30]] });
const TRANSISTOR_PINS = [[0, -30], [-30, 0], [0, 30]] as const;
const GROUND: Part = { kind: "ground", pins: [[0, 0]], end: [0, 18] };

const LIBRARY: Record<string, Part> = {
    GND: GROUND,
    R: flat("resistor"), R_SPICE: flat("resistor"), RFR: flat("resistor"),
    C: flat("capacitor"), C_SPICE: flat("capacitor"), L: flat("inductor"), L_SPICE: flat("inductor"),
    Diode: source("diode"), DIODE_SPICE: source("diode"), tunnel: source("diode"),
    Vdc: source("voltage"), Vac: source("sine"), Pac: source("sine"), S4Q_V: source("voltage"), src_eqndef: source("voltage"),
    vPWL: source("pulse"), Vpulse: source("pulse"), Vrect: source("pulse"), Vexp: source("pulse"), Vfile: source("pulse"),
    Idc: source("current"), Iac: source("current"), Ipulse: source("current"), Irect: source("current"), Iexp: source("current"),
    S4Q_I: source("current"), S4Q_Ieqndef: source("current"), IProbe: flat("current"), Switch: flat("switch"),
    VCVS: controlled("controlledVoltage"), CCVS: controlled("controlledVoltage"),
    VCCS: controlled("controlledCurrent"), CCCS: controlled("controlledCurrent"),
    Relais: { kind: "switch", pins: [[30, -30], [30, 30]], control: [[-30, -30], [-30, 30]] },
    OpAmp: { kind: "opamp", pins: [[-30, -20], [-30, 20], [40, 0]] },
    NPN_SPICE: { kind: "npn", pins: TRANSISTOR_PINS }, PNP_SPICE: { kind: "pnp", pins: TRANSISTOR_PINS },
    NMOS_SPICE: { kind: "nmos", pins: TRANSISTOR_PINS, bulk: [20, 0] }, PMOS_SPICE: { kind: "pmos", pins: TRANSISTOR_PINS, bulk: [20, 0] },
};

/** Transistors whose polarity is their first value. `_BJT` and `_MOSFET` have three pins, the others a fourth. */
function transistor({ type, values }: Component): Part | undefined {
    const positive = /^p/i.test(values[0]?.value ?? "");
    if (type === "_BJT" || type === "BJT") return { kind: positive ? "pnp" : "npn", pins: TRANSISTOR_PINS };
    if (type === "JFET") return { kind: positive ? "pjf" : "njf", pins: TRANSISTOR_PINS };
    if (type === "_MOSFET") return { kind: positive ? "pmos" : "nmos", pins: TRANSISTOR_PINS };
    if (type === "MOSFET") return { kind: positive ? "pmos" : "nmos", pins: TRANSISTOR_PINS, bulk: [20, 0] };
    return undefined;
}

const SIMULATION: Record<string, string> = {
    ".AC": "AC simulation", ".DC": "DC simulation", ".TR": "Transient simulation", ".SP": "S-parameter simulation",
    ".SW": "Parameter sweep", ".HB": "Harmonic balance", ".FFT": "Spectrum", ".FOURIER": "Fourier", ".NOISE": "Noise simulation",
    ".CUSTOMSIM": "Custom simulation", Eqn: "Equation", NutmegEq: "Equation", SpiceModel: "SPICE model", SpicePar: "SPICE parameters",
    SpiceInclude: "SPICE include",
};

/** What is not a part: simulations, equations, models and settings, all of them text. */
const isText = (type: string) => /^\.|^(Eqn|NutmegEq|SpicePar|SpiceModel|SpiceInclude|SpiceLib|SPICEINIT|SpGlobPar|SpiceFunc|INCLSCR|SpiceNodeset|SpiceIC|K_SPICE)$/.test(type);

/** The lines, texts and pins people draw with, on a sheet or in the symbol of one. */
function drawPainting(pen: Pen, line: string, role: Role, connections: Connections): void {
    const [type, ...words] = line.replace(/^<|>$/g, "").split(/\s+/);
    const [x, y, width, height, ...rest] = words.map(Number);
    if (type === "Line") pen.line([[x, y], [x + width, y + height]], { role });
    else if (type === "Arrow") {
        const length = Math.hypot(width, height) || 1;
        const [along, across] = [[width / length, height / length], [-height / length, width / length]];
        const tip: Point = [x + width, y + height];
        const [back, half] = [rest[0], rest[1] / 2];
        pen.line([[x, y], tip], { role });
        pen.line([1, 0, -1].map((side): Point => side === 0 ? tip : [
            tip[0] - along[0] * back + side * across[0] * half, tip[1] - along[1] * back + side * across[1] * half,
        ]), { role });
    } else if (type === "Rectangle") pen.rectangle([x, y], [x + width, y + height], { role });
    else if (type === "Ellipse") pen.arc([x + width / 2, y + height / 2], width / 2, height / 2, 0, 360, { role });
    // Sixteenths of a degree, against the clock.
    else if (type === "EArc") pen.arc([x + width / 2, y + height / 2], width / 2, height / 2, -rest[0] / 16, -rest[1] / 16, { role });
    else if (type === "Text") {
        const [, size, angle, text] = /^<Text \S+ \S+ (\d+) \S+ (-?\d+) "(.*)">$/.exec(line) ?? [];
        if (text) pen.text([x, y], unescape(text), { size: Number(size) * 1.5, quarters: -Number(angle) / 90, edge: "top", role: "note" });
    } else if (type === ".PortSym") connections.pin(pen.at([x, y]));
}

/** A graph, as a frame that says what it plots: its curves are in the results, not in the schematic. */
function drawDiagram(pen: Pen, line: string, curves: string[]): void {
    const [type, ...words] = line.slice(1).split(/\s+/);
    const [x, y, width, height] = words.map(Number);
    if (![x, y, width, height].every(Number.isFinite)) return;
    pen.rectangle([x, y - height], [x + width, y], { role: "note", dashed: true });
    const middle: Point = [x + width / 2, y - height / 2];
    pen.text(middle, [type === "Tab" ? "Table" : "Graph", ...curves], { size: LINE_HEIGHT, align: "middle", edge: "middle", role: "note" });
}

/** Each graph is followed by its curves, and by the marks people drew on it. */
function drawDiagrams(pen: Pen, lines: string[]): void {
    const diagrams: Array<{ line: string; curves: string[] }> = [];
    for (const line of lines) {
        const curve = /^<"([^"]*)"/.exec(line);
        if (curve) diagrams[diagrams.length - 1]?.curves.push(curve[1]);
        else if (/^<(?!Line|Arrow|Text|Rectangle|Ellipse|EArc|Mkr)[A-Za-z]\w* -?\d+ -?\d+ \d+ \d+ /.test(line)) diagrams.push({ line, curves: [] });
    }
    diagrams.forEach(({ line, curves }) => drawDiagram(pen, line, curves));
}

function drawWires(pen: Pen, lines: string[], connections: Connections): void {
    for (const line of lines) {
        const match = /^<(-?\d+) (-?\d+) (-?\d+) (-?\d+) "([^"]*)" (-?\d+) (-?\d+)/.exec(line);
        if (!match) continue;
        const [x1, y1, x2, y2] = match.slice(1, 5).map(Number);
        // A name can also be put on a point, as a wire without length.
        if (x1 !== x2 || y1 !== y2) {
            pen.line([[x1, y1], [x2, y2]], { role: "wire" });
            connections.wire([x1, y1], [x2, y2]);
        } else connections.pin([x1, y1]);
        if (match[5]) pen.text([Number(match[6]), Number(match[7])], match[5], { size: LINE_HEIGHT, role: "label", edge: "top" });
    }
}

const symbolFile = ({ type, values }: Component) => type === "Sub" ? values[0]?.value : undefined;
const componentsOf = (found: Map<string, string[]>) => (found.get("Components") ?? []).map(readComponent).filter((component) => component !== null);

function drawComponent(page: Pen, component: Component, files: ReadonlyMap<string, string>, connections: Connections): void {
    const { type, name, at, values } = component;
    const pen = page.placed(chain(translate(...at), turn(-component.turns), scale(1, component.mirrored ? -1 : 1)));
    const part = LIBRARY[type] ?? transistor(component);
    const file = files.get(symbolFile(component) ?? "");
    const symbol = file === undefined ? [] : sections(file).get("Symbol") ?? [];
    const texts = values.flatMap(({ value, shown }) => shown ? [value] : []);
    if (part) placePart(pen, part, connections);
    else if (symbol.length > 0) symbol.forEach((line) => drawPainting(pen, line, "part", connections));
    else if (type === "Port") {
        connections.pin(at);
        pen.circle([-6, 0], 6);
    } else if (isText(type)) {
        page.text(component.text, [name, SIMULATION[type] ?? type.replace(/^\./, ""), ...texts.flatMap((text) => text.split("\n"))], { size: LINE_HEIGHT, edge: "top" });
        return;
    } else connections.symbolNotFound(symbolFile(component) ?? (type === "Lib" || type === "SpLib" ? values[1]?.value : undefined) ?? type, at);
    if (type !== "GND") texts.unshift(name);
    page.text(component.text, texts.join("\n"), { size: LINE_HEIGHT, edge: "top" });
}

function draw(content: string, files: ReadonlyMap<string, string>) {
    const pen = new Pen();
    const connections = new Connections();
    const found = sections(content);
    drawWires(pen, found.get("Wires") ?? [], connections);
    for (const component of componentsOf(found)) drawComponent(pen, component, files, connections);
    drawDiagrams(pen, found.get("Diagrams") ?? []);
    for (const line of found.get("Paintings") ?? []) drawPainting(pen, line, "note", connections);
    connections.draw(pen, 10);
    return { shapes: pen.shapes, box: pen.box(), missing: connections.missing };
}

export const qucs: CircuitFormat = {
    matches: (content) => /^\s*<Qucs(-S)? Schematic /.test(content),
    // The symbol of a subcircuit is in its own schematic.
    symbols: (content) => [...new Set(componentsOf(sections(content)).map(symbolFile).filter((file) => file !== undefined))],
    folders: () => ["."],
    draw,
};
