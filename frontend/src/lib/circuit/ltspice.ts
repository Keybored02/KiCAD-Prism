/** Schematics and symbols of LTspice, with Y going down. */

import { Connections } from "./connections";
import { chain, Pen, scale, translate, turn, type Matrix, type Point, type Role } from "./drawing";
import type { CircuitFormat } from "./formats";
import { drawPart, pinsOf, placePart, type Part, type TwoPinPart } from "./parts";

interface TextPlace {
    at: Point;
    justification: string;
    size: number;
}

interface Placed {
    name: string;
    matrix: Matrix;
    /** By number: 0 is the reference, 3 the value. */
    windows: Map<number, TextPlace>;
    attributes: Map<string, string>;
}

/** The attribute each window shows. */
const WINDOW: Record<number, string> = {
    0: "InstName", 3: "Value", 38: "SpiceModel", 39: "SpiceLine", 40: "SpiceLine2", 123: "Value2",
};

const numbers = (words: string[]) => words.map(Number);
const linesOf = (content: string) => content.split(/\r?\n/).map((line) => line.trim());

/** The height of a line of text, for each of LTspice's sizes. Size 0 of a window hides it. */
const textSize = (size: number) => 14 * ([0.625, 1, 1.5, 2, 2.5, 3.5, 5, 7][size] ?? 1.5);

function drawText(pen: Pen, { at, justification, size }: TextPlace, content: string | string[], role: Role): void {
    const vertical = /^V[A-Z]/.test(justification);
    const side = vertical ? justification.slice(1) : justification;
    pen.text(at, content, {
        size: textSize(size), role, quarters: vertical ? -1 : 0,
        align: side === "Left" ? "start" : side === "Right" ? "end" : "middle",
        edge: side === "Top" ? "top" : side === "Bottom" ? "bottom" : "middle",
    });
}

function drawShape(pen: Pen, [type, , ...words]: string[], role: Role, inSymbol: boolean): void {
    const [x1, y1, x2, y2, ...rest] = numbers(words);
    const style = { role, dashed: (type === "ARC" ? rest[4] : rest[0]) > 0 };
    const centre: Point = [(x1 + x2) / 2, (y1 + y2) / 2];
    const [rx, ry] = [Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2];
    if (type === "LINE") pen.line([[x1, y1], [x2, y2]], style);
    else if (type === "RECTANGLE") pen.rectangle([x1, y1], [x2, y2], style);
    else if (type === "CIRCLE") pen.arc(centre, rx, ry, 0, 360, style);
    else if (type === "ARC") {
        const angle = (x: number, y: number) => (Math.atan2((y - centre[1]) / (ry || 1), (x - centre[0]) / (rx || 1)) * 180) / Math.PI;
        const [first, second] = [angle(rest[0], rest[1]), angle(rest[2], rest[3])];
        // A symbol's arc goes from its first point to its second against the clock, a sheet's the other way about.
        const [start, end] = inSymbol ? [first, second] : [second, first];
        pen.arc(centre, rx, ry, start, -((((start - end) % 360) + 360) % 360 || 360), style);
    }
}

/** The name in a `SYMBOL` line can have spaces, and folders with one or two backslashes. */
const symbolName = (words: string[]) => words.slice(1, -3).join(" ").replace(/\\+/g, "/");

const SHAPE = /^(LINE|RECTANGLE|CIRCLE|ARC) /;

function readWindow(words: string[]): [number, TextPlace] {
    const [number, x, y] = numbers(words);
    return [number, { at: [x, y], justification: words[3], size: Number(words[4]) }];
}

function drawAttributes(pen: Pen, windows: Map<number, TextPlace>, attributes: Map<string, string>): void {
    for (const [number, place] of windows) {
        const value = attributes.get(WINDOW[number]);
        if (value && place.size > 0 && place.justification !== "Invisible") drawText(pen, place, value, "text");
    }
}

/** A symbol file beside the circuit. */
function drawSymbol(pen: Pen, content: string, placed: Placed, connections: Connections): void {
    const windows = new Map<number, TextPlace>();
    const attributes = new Map<string, string>();
    let pin: TextPlace | null = null;
    for (const line of linesOf(content)) {
        const words = line.split(/\s+/);
        if (SHAPE.test(line)) drawShape(pen, words, "part", true);
        else if (words[0] === "WINDOW") windows.set(...readWindow(words.slice(1)));
        else if (words[0] === "SYMATTR") attributes.set(words[1], words.slice(2).join(" "));
        else if (words[0] === "TEXT") {
            const [x, y] = numbers(words.slice(1));
            drawText(pen, { at: [x, y], justification: words[3], size: Number(words[4]) }, words.slice(5).join(" "), "part");
        } else if (words[0] === "PIN") {
            const [x, y] = numbers(words.slice(1));
            connections.pin(pen.at([x, y]));
            const [vertical, side] = [/^V[A-Z]/.test(words[3]), words[3].replace(/^V(?=[A-Z])/, "")];
            const offset = Number(words[4]);
            const moved: Record<string, Point> = {
                LEFT: [x + offset, y], RIGHT: [x - offset, y], TOP: [x, y + offset], BOTTOM: [x, y - offset],
            };
            const at: Point | undefined = vertical && side === "LEFT" ? [x, y - offset] : vertical && side === "RIGHT" ? [x, y + offset] : moved[side];
            pin = at ? { at, justification: (vertical ? "V" : "") + side[0] + side.slice(1).toLowerCase(), size: 1 } : null;
        } else if (words[0] === "PINATTR" && words[1] === "PinName" && pin) drawText(pen, pin, words[2] ?? "", "note");
    }
    drawAttributes(pen, new Map([...windows, ...placed.windows]), new Map([...attributes, ...placed.attributes]));
}

const upright = (kind: TwoPinPart, x: number, top: number, bottom: number): Part => ({ kind, pins: [[x, top], [x, bottom]] });
const controlled = (kind: TwoPinPart): Part => ({ kind, pins: [[0, 16], [0, 96]], control: [[-48, 32], [-48, 80]] });
const RESISTOR = upright("resistor", 16, 16, 96);
const INDUCTOR = upright("inductor", 16, 16, 96);
const VOLTAGE = upright("voltage", 0, 16, 96);
const NPN: Part = { kind: "npn", pins: [[64, 0], [0, 48], [64, 96]] };
const PNP: Part = { kind: "pnp", pins: [[64, 0], [0, 48], [64, 96]] };
const NMOS: Part = { kind: "nmos", pins: [[48, 0], [0, 80], [48, 96]] };
const PMOS: Part = { kind: "pmos", pins: [[48, 0], [0, 80], [48, 96]] };

/** The parts of LTspice's own library, where their pins are. */
const LIBRARY: Record<string, Part> = {
    res: RESISTOR, res2: RESISTOR, ind: INDUCTOR, ind2: INDUCTOR,
    cap: upright("capacitor", 16, 0, 64), polcap: upright("polarized", 16, 0, 64),
    diode: upright("diode", 16, 0, 64), zener: upright("zener", 16, 0, 64), schottky: upright("schottky", 16, 0, 64),
    led: upright("led", 16, 0, 64), varactor: upright("varactor", 16, 0, 64),
    voltage: VOLTAGE, bv: VOLTAGE, h: VOLTAGE, "misc/battery": upright("battery", 0, 16, 96), "misc/cell": upright("battery", 0, 0, 64),
    "misc/signal": upright("sine", 0, 16, 96), "misc/xtal": upright("crystal", 16, 0, 64), ferritebead: upright("inductor", 0, -32, 32),
    current: upright("current", 0, 0, 80), bi: upright("current", 0, 0, 80), bi2: upright("current", 0, 0, 80),
    f: upright("current", 0, 0, 80), load: upright("current", 0, 0, 80),
    e: controlled("controlledVoltage"), g: controlled("controlledCurrent"), sw: { ...controlled("switch") },
    npn: NPN, npn2: NPN, npn3: NPN, pnp: PNP, pnp2: PNP,
    nmos: NMOS, nmos3: NMOS, nmos4: { ...NMOS, bulk: [48, 48] } as Part,
    pmos: PMOS, pmos3: PMOS, pmos4: { ...PMOS, bulk: [48, 48] } as Part,
    njf: { kind: "njf", pins: [[48, 0], [0, 64], [48, 96]] }, pjf: { kind: "pjf", pins: [[48, 0], [0, 64], [48, 96]] },
};

/** The two ways LTspice's amplifiers and comparators have their pins. */
const AMPLIFIERS: Part[] = [
    { kind: "opamp", pins: [[-32, 80], [-32, 48], [32, 64]], supply: [[0, 32], [0, 96]] },
    { kind: "opamp", pins: [[-32, 16], [-32, -16], [32, 0]], supply: [[0, -32], [0, 32]] },
];

function libraryPart(name: string, pen: Pen, connections: Connections): Part | undefined {
    const key = name.toLowerCase();
    if (!/^(opamps|comparators)\//.test(key)) return LIBRARY[key];
    // There are hundreds, so the wires tell which it is. One with neither set of pins is some other shape.
    return AMPLIFIERS.find((part) => part.pins.every((pin) => connections.reaches(pen.at(pin))));
}

/** Where the reference and value of a library part go when the circuit does not say. */
function libraryWindows(part: Part): Map<number, TextPlace> {
    const pins = pinsOf(part);
    const xs = pins.map(([x]) => x);
    const ys = pins.map(([, y]) => y);
    const [right, top, bottom] = [Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const beside = part.kind === "opamp" ? 24 : part.pins.length === 2 ? right + 20 : right + 10;
    const inset = part.kind === "opamp" ? 4 : part.pins.length === 2 ? 8 : 32;
    return new Map([
        [0, { at: [beside, top + inset], justification: "Left", size: 2 }],
        [3, { at: [beside, bottom - inset], justification: "Left", size: 2 }],
    ]);
}

function drawFlag(pen: Pen, at: Point, name: string, connections: Connections, port: string | undefined): void {
    if (name === "0") return drawPart(pen, { kind: "ground", pins: [at], end: [at[0], at[1] + 24] });
    // Away from the wire, so the name does not lie on it.
    const [x, y] = connections.freeSide(at);
    const size = textSize(2);
    let from = at;
    if (port) {
        from = [at[0] + x * 48, at[1] + y * 48];
        drawPart(pen, port === "Out" ? { kind: "output", pins: [at], end: from } : { kind: "input", pins: [at], end: from });
    }
    pen.text([from[0] + x * 5, from[1] + y * 5], name, {
        size, role: "label",
        align: x > 0 ? "start" : x < 0 ? "end" : "middle",
        edge: x !== 0 ? "middle" : y > 0 ? "top" : "bottom",
    });
}

function draw(content: string, files: ReadonlyMap<string, string>) {
    const pen = new Pen();
    const connections = new Connections();
    const placed: Placed[] = [];
    const flags: Array<{ at: Point; name: string; port?: string }> = [];
    for (const line of linesOf(content)) {
        const words = line.split(/\s+/);
        const last = placed[placed.length - 1];
        if (words[0] === "WIRE") {
            const [x1, y1, x2, y2] = numbers(words.slice(1));
            pen.line([[x1, y1], [x2, y2]], { role: "wire" });
            connections.wire([x1, y1], [x2, y2]);
        } else if (words[0] === "FLAG") {
            const [x, y] = numbers(words.slice(1));
            flags.push({ at: [x, y], name: words.slice(3).join(" ") });
            connections.pin([x, y]);
        } else if (words[0] === "IOPIN" && flags.length > 0) flags[flags.length - 1].port = words[3];
        else if (words[0] === "SYMBOL") {
            const [x, y] = numbers(words.slice(-3));
            const side = words[words.length - 1];
            placed.push({
                name: symbolName(words),
                // Turned, and then mirrored.
                matrix: chain(translate(x, y), scale(side[0] === "M" ? -1 : 1, 1), turn(Number(side.slice(1)) / 90)),
                windows: new Map(), attributes: new Map(),
            });
        } else if (words[0] === "WINDOW" && last) last.windows.set(...readWindow(words.slice(1)));
        else if (words[0] === "SYMATTR" && last) last.attributes.set(words[1], words.slice(2).join(" "));
        else if (words[0] === "TEXT") {
            const [, x, y, justification, size, text] = /^TEXT (\S+) (\S+) (\S+) (\S+) (.*)$/.exec(line) ?? [];
            if (text) {
                drawText(pen, { at: [Number(x), Number(y)], justification, size: Number(size) },
                    text.replace(/^[!;]/, "").split("\\n"), text[0] === "!" ? "text" : "note");
            }
        } else if (SHAPE.test(line)) drawShape(pen, words, "note", false);
    }

    for (const symbol of placed) {
        const own = pen.placed(symbol.matrix);
        const file = files.get(fileName(symbol.name));
        const part = file === undefined ? libraryPart(symbol.name, own, connections) : undefined;
        if (file !== undefined) drawSymbol(own, file, symbol, connections);
        else if (part) {
            placePart(own, part, connections);
            if (part.kind === "opamp") symbol.attributes.set("Value", symbol.attributes.get("Value") ?? symbol.name.replace(/^.*[\\/]/, ""));
            drawAttributes(own, new Map([...libraryWindows(part), ...symbol.windows]), symbol.attributes);
        } else connections.symbolNotFound(symbol.name, own.at([0, 0]), symbol.attributes.get("InstName"));
    }
    for (const { at, name, port } of flags) drawFlag(pen, at, name, connections, port);
    connections.draw(pen, 16, (name) => name.replace(/^.*[\\/]/, ""));
    return { shapes: pen.shapes, box: pen.box(), missing: connections.missing };
}

const fileName = (symbol: string) => `${symbol}.asy`;

export const ltspice: CircuitFormat = {
    matches: (content) => /^\s*Version 4(\.\d+)?\s+SHEET /.test(content),
    symbols: (content) => [...new Set(linesOf(content).flatMap((line) => {
        const name = line.startsWith("SYMBOL ") ? symbolName(line.split(/\s+/)) : "";
        return name && !LIBRARY[name.toLowerCase()] ? [fileName(name)] : [];
    }))],
    folders: () => [".", "sym", "symbols"],
    draw,
};
