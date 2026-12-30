/** Schematics and symbols of gschem and Lepton EDA, in thousandths of an inch with Y going up. */

import { Connections } from "./connections";
import { chain, Pen, scale, translate, turn, type Matrix, type Point, type Role } from "./drawing";
import type { CircuitFormat } from "./formats";
import { placePart, type Part, type TwoPinPart } from "./parts";

interface Item {
    type: string;
    fields: number[];
    /** The lines under a text or a path, or the symbol's file name. */
    lines: string[];
    attributes: Item[];
    /** What is in an embedded symbol. */
    symbol?: Item[];
}

const EMBEDDED = "EMBEDDED";

function parse(content: string): Item[] {
    const lines = content.split(/\r?\n/);
    let at = 0;

    function read(end: string): Item[] {
        const items: Item[] = [];
        while (at < lines.length) {
            const line = lines[at++];
            const type = line[0];
            const last = items[items.length - 1];
            if (type === end) break;
            if (type === "{") {
                const attributes = read("}");
                if (last) last.attributes = attributes;
            } else if (type === "[") {
                const symbol = read("]");
                if (last) last.symbol = symbol;
            } else if (/^[LGBVATNUPCH] /.test(line)) {
                const words = line.split(/ +/).slice(1);
                const item: Item = { type, fields: words.map(Number), lines: [], attributes: [] };
                if (type === "C") item.lines = [words.slice(5).join(" ")];
                else if (type === "T") item.lines = lines.slice(at, at += item.fields[8] || 1);
                else if (type === "H") item.lines = lines.slice(at, at += item.fields[12] || 0);
                else if (type === "G") {
                    item.lines = lines.slice(at, at += 1);
                    if (item.fields[6] === 1) while (at < lines.length && lines[at++] !== ".") { /* the picture itself */ }
                }
                items.push(item);
            }
        }
        return items;
    }
    return read("");
}

const symbolName = (item: Item) => item.lines[0].startsWith(EMBEDDED) ? item.lines[0].slice(EMBEDDED.length) : item.lines[0];
const isAttribute = (item: Item) => item.type === "T" && /^[^=\s][^=]*=/.test(item.lines[0]);

/** The nine places `at` can be in a text: left to right, then bottom to top. Y goes up, so the lower edge is `top`. */
const ALIGN = ["start", "middle", "end"] as const;
const EDGE = ["top", "middle", "bottom"] as const;

function drawText(pen: Pen, item: Item, role: Role): void {
    const [x, y, , size, visible, show, angle, place] = item.fields;
    if (visible !== 1) return;
    let lines = item.lines;
    if (isAttribute(item) && show !== 0) {
        const split = lines[0].indexOf("=");
        lines = show === 1 ? [lines[0].slice(split + 1), ...lines.slice(1)] : [lines[0].slice(0, split)];
    }
    pen.text([x, y], lines.map((line) => line.replace(/\\_/g, "").replace(/\\\\/g, "\\")), {
        size: size * 18, role, quarters: angle / 90, align: ALIGN[Math.floor(place / 3)], edge: EDGE[place % 3],
    });
}

function drawPath(pen: Pen, item: Item, style: { dashed: boolean; filled: boolean }): void {
    const tokens = item.lines.join(" ").match(/[a-z]|-?[\d.]+/gi) ?? [];
    const commands: Array<[string, ...Point[]]> = [];
    let command = "";
    let current: Point = [0, 0];
    for (let at = 0; at < tokens.length;) {
        if (/[a-z]/i.test(tokens[at])) command = tokens[at++];
        const letter = command.toUpperCase();
        if (letter === "Z") {
            commands.push(["Z"]);
            continue;
        }
        const count = letter === "C" ? 3 : 1;
        const values = tokens.slice(at, at += count * 2).map(Number);
        if (!"MLC".includes(letter) || values.length < count * 2 || values.some(Number.isNaN)) break;
        const from = command === letter || commands.length === 0 ? [0, 0] : current;
        const points = Array.from({ length: count }, (_, index): Point => [from[0] + values[2 * index], from[1] + values[2 * index + 1]]);
        current = points[count - 1];
        commands.push([letter, ...points]);
        if (letter === "M") command = command === "M" ? "L" : "l";
    }
    if (commands[0]?.[0] === "M") pen.path(commands, style);
}

/** Lines, boxes, circles, arcs and paths: what a symbol and a sheet are both drawn with. */
function drawShape(pen: Pen, item: Item, role: Role): void {
    const [a, b, c, d, e] = item.fields;
    const dash = { L: 7, B: 7, V: 6, A: 8, H: 3 }[item.type];
    const fill = { B: 10, V: 9, H: 6 }[item.type];
    const style = {
        role,
        dashed: dash !== undefined && item.fields[dash] > 0,
        filled: fill !== undefined && item.fields[fill] === 1,
    };
    if (item.type === "L") pen.line([[a, b], [c, d]], style);
    else if (item.type === "B" || item.type === "G") pen.rectangle([a, b], [a + c, b + d], style);
    else if (item.type === "V") pen.circle([a, b], c, style);
    else if (item.type === "A") pen.arc([a, b], c, c, d, e, style);
    else if (item.type === "H") drawPath(pen, item, style);
    else if (item.type === "P") pen.line([[a, b], [c, d]], { role: "pin" });
}

function drawSymbol(pen: Pen, items: Item[], connections: Connections): void {
    for (const item of items) {
        // The sheet has its own copy of a symbol's attributes, such as the reference.
        if (item.type === "T") {
            if (!isAttribute(item)) drawText(pen, item, "part");
        } else drawShape(pen, item, "part");
        if (item.type === "P") {
            const [x1, y1, x2, y2, , , end] = item.fields;
            connections.pin(pen.at(end === 1 ? [x2, y2] : [x1, y1]));
            item.attributes.forEach((attribute) => drawText(pen, attribute, "note"));
        }
    }
}

const flat = (kind: TwoPinPart, y: number, length = 900): Part => ({ kind, pins: [[0, y], [length, y]] });
const upright = (kind: TwoPinPart): Part => ({ kind, pins: [[300, 1200], [300, 0]] });
const controlled = (kind: TwoPinPart): Part => ({ kind, pins: [[1500, 700], [1500, 100]], control: [[0, 700], [0, 100]] });
const bipolar = (kind: "npn" | "pnp", x = 500): Part => ({ kind, pins: [[x, 1000], [0, 500], [x, 0]] });
const field = (kind: "nmos" | "pmos"): Part => ({ kind, pins: [[500, 800], [0, 400], [500, 0]], bulk: [700, 400] });
const POWER: Part = { kind: "power", pins: [[200, 0]], end: [200, 420] };
const GROUND: Part = { kind: "ground", pins: [[100, 300]], end: [100, 0] };

/** The parts of gschem's own library a simulation uses, where its pins are. A name without its number stands for every variant. */
const LIBRARY: Record<string, Part> = {
    "resistor": flat("resistor", 100),
    "capacitor": flat("capacitor", 200), "capacitor-2": flat("polarized", 200),
    "capacitor-3": flat("polarized", 200), "capacitor-4": flat("polarized", 200),
    "inductor": flat("inductor", 100), "coil-1": flat("inductor", 0, 1000), "coil-2": flat("inductor", 100, 1000),
    "diode": flat("diode", 200), "diode-2": flat("zener", 300), "diode-3": { kind: "diode", pins: [[900, 200], [0, 200]] },
    "zener": flat("zener", 200), "schottky": flat("schottky", 200),
    "led": flat("led", 200), "led-2": flat("led", 100), "led-3": { kind: "led", pins: [[900, 200], [0, 200]] },
    "voltage": flat("voltage", 200), "current": flat("current", 200), "battery": flat("battery", 200, 700),
    "fuse": flat("fuse", 0), "crystal": flat("crystal", 100, 700),
    "vdc": upright("voltage"), "vac": upright("sine"), "vsin": upright("sine"), "vpulse": upright("pulse"),
    "vpwl": upright("pulse"), "vexp": upright("pulse"),
    "idc": upright("current"), "isin": upright("current"), "ipulse": upright("current"), "ipwl": upright("current"),
    "vcvs": controlled("controlledVoltage"), "ccvs": controlled("controlledVoltage"),
    "vccs": controlled("controlledCurrent"), "cccs": controlled("controlledCurrent"),
    "npn": bipolar("npn"), "npn-3": bipolar("npn", 600), "pnp": bipolar("pnp"), "pnp-3": bipolar("pnp", 600),
    "nmos": field("nmos"), "pmos": field("pmos"),
    "nmos-3": { kind: "nmos", pins: [[500, 800], [0, 200], [500, 0]] },
    "pmos-3": { kind: "pmos", pins: [[500, 800], [0, 200], [500, 0]] },
    "opamp": { kind: "opamp", pins: [[0, 600], [0, 200], [1000, 400]], supply: [[500, 800], [500, 0]] },
    "opamp-2": { kind: "opamp", pins: [[0, 800], [0, 200], [1100, 500]], supply: [[500, 1000], [500, 0]] },
    "gnd": GROUND, "vcc": POWER, "vdd": POWER, "vee": POWER, "vss": POWER, "generic-power": POWER,
    "in": { kind: "input", pins: [[600, 100]], end: [0, 100] },
    "input": { kind: "input", pins: [[800, 100]], end: [0, 100] },
    "out": { kind: "output", pins: [[0, 100]], end: [600, 100] },
    "output": { kind: "output", pins: [[0, 100]], end: [800, 100] },
};

/** Names of the supplies the library draws with their voltage, such as `5V-plus-1.sym`. */
const VOLTAGE = /^([\d.]+V)-(plus|minus)$/;

function drawLibraryPart(pen: Pen, name: string, connections: Connections): boolean {
    const variant = name.replace(/\.sym$/, "");
    const base = variant.replace(/-\d+$/, "");
    const voltage = VOLTAGE.exec(base);
    const part = LIBRARY[variant] ?? LIBRARY[base] ?? (voltage ? POWER : undefined);
    if (!part) return false;
    placePart(pen, part, connections);
    if (part === POWER && base !== "generic-power") {
        const text = voltage ? `${voltage[2] === "plus" ? "+" : "-"}${voltage[1]}` : base[0].toUpperCase() + base.slice(1);
        pen.text([200, 250], text, { size: 140, align: "middle", edge: "top", role: "label" });
    }
    return true;
}

/** Symbols that are a frame or a note, so nothing is lost without them. */
const FRAME = /^(title-|copyleft|spice-(directive|include|model|options)|nc-)/;

function placement([x, y, , angle, mirrored]: number[]): Matrix {
    return chain(translate(x, y), turn(angle / 90), scale(mirrored ? -1 : 1, 1));
}

function draw(content: string, files: ReadonlyMap<string, string>) {
    const page = new Pen(scale(1, -1));
    const connections = new Connections();
    const symbols = new Map<string, Item[]>();
    for (const [name, text] of files) symbols.set(name, parse(text));

    for (const item of parse(content)) {
        const [a, b, c, d] = item.fields;
        if (item.type === "N") {
            connections.wire([a, -b], [c, -d]);
            page.line([[a, b], [c, d]], { role: "wire" });
        } else if (item.type === "U") page.line([[a, b], [c, d]], { role: "bus" });
        else if (item.type === "T") drawText(page, item, "text");
        else if (item.type === "C") {
            const pen = page.placed(placement(item.fields));
            const name = symbolName(item);
            const symbol = item.symbol ?? symbols.get(name);
            if (symbol) drawSymbol(pen, symbol, connections);
            else if (!drawLibraryPart(pen, name, connections) && !FRAME.test(name)) connections.symbolNotFound(name, pen.at([0, 0]));
        } else drawShape(page, item, "note");
        item.attributes.forEach((attribute) => drawText(page, attribute, item.type === "N" ? "label" : "text"));
    }
    connections.draw(page.placed(scale(1, -1)), 100, (name) => name.replace(/\.sym$/, ""));
    return { shapes: page.shapes, box: page.box(), missing: connections.missing };
}

export const gschem: CircuitFormat = {
    matches: (content) => /^v \d{8}( \d+)?\s*$/m.test(content.slice(0, 200)) && !content.startsWith("v {"),
    symbols: (content) => [...new Set(parse(content).flatMap((item) => item.type === "C" && !item.symbol ? [symbolName(item)] : []))],
    // The folder's own settings name the folders of its symbols.
    settings: "gafrc",
    folders: (settings) => {
        const named = [...settings.matchAll(/^\s*\(component-library\s+"([^"$]+)"/gm)].map((match) => match[1]);
        return named.length > 0 ? [...named, "."] : [".", "sym", "symbols"];
    },
    draw,
};
