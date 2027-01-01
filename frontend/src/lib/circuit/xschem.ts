/** Schematics and symbols of Xschem, with Y going down. */

import { Connections } from "./connections";
import { chain, Pen, scale, translate, turn, type Matrix, type Point, type Role } from "./drawing";
import type { CircuitFormat } from "./formats";
import { placePart, type Part, type TwoPinPart } from "./parts";

interface Item {
    type: string;
    numbers: number[];
    /** What is in braces: attributes, or the text or symbol name before them. */
    braces: string[];
    /** What is in an embedded symbol. */
    symbol?: Item[];
}

const PIN_LAYER = 5;

function parse(content: string): Item[] {
    let at = 0;

    function braces(): string {
        let depth = 1;
        let text = "";
        for (at += 1; at < content.length; at += 1) {
            const letter = content[at];
            if (letter === "\\" && at + 1 < content.length) {
                at += 1;
                // Kept before a quote, which it takes out of an attribute's value.
                text += /[{}\\]/.test(content[at]) ? content[at] : letter + content[at];
                continue;
            }
            if (letter === "{") depth += 1;
            else if (letter === "}") depth -= 1;
            if (depth === 0) break;
            text += letter;
        }
        at += 1;
        return text;
    }

    function read(): Item[] {
        const items: Item[] = [];
        let item: Item | null = null;
        while (at < content.length) {
            const letter = content[at];
            if (letter === "{") {
                const text = braces();
                item?.braces.push(text);
            } else if (letter === "[") {
                at += 1;
                const symbol = read();
                if (item) item.symbol = symbol;
            } else if (letter === "]") {
                at += 1;
                return items;
            } else if (/[A-Za-z]/.test(letter)) {
                item = { type: letter, numbers: [], braces: [] };
                items.push(item);
                at += 1;
            } else {
                const word = /^[^\s{}[\]]+/.exec(content.slice(at, at + 40))?.[0];
                if (word) item?.numbers.push(Number(word));
                at += word?.length ?? 1;
            }
        }
        return items;
    }
    return read();
}

/** `name=value` pairs, where a value in quotes can have spaces and lines. */
function attributesOf(text = ""): Map<string, string> {
    return new Map([...text.matchAll(/([^\s=]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|(\S*))/g)]
        .map((match) => [match[1], (match[2] ?? match[3] ?? "").replace(/\\(.)/g, "$1")]));
}

/** Names end in `.sym`, except in old files. A name with a command or variable in it is no file here. */
function symbolFile(name: string): string | null {
    if (/^(\/|[A-Za-z]:|~)|[$[(]/.test(name)) return null;
    return /\.\w+$/.test(name) ? name : `${name}.sym`;
}

const baseName = (name: string) => name.replace(/^.*\//, "").replace(/\.sym$/, "");

/** An `@name` in a symbol's text stands for that attribute of the part. */
function fill(text: string, name: string, attributes: Map<string, string>): string {
    if (/^tcleval\(/.test(text)) return "";
    return text.replace(/@(\w+)/g, (_match, key: string) => key === "symname" ? baseName(name) : attributes.get(key) ?? "");
}

function drawText(pen: Pen, item: Item, content: string, role: Role): void {
    const [x, y, quarters, flipped, size] = item.numbers;
    const settings = attributesOf(item.braces[1]);
    // Results of a simulation, such as `@#0:net_name`, are not in the schematic.
    if (settings.get("hide") === "true" || content.includes("@#")) return;
    pen.placed(chain(translate(x, y), turn(quarters), scale(flipped ? -1 : 1, 1))).text([0, 0], content, {
        size: size * 50, role,
        align: settings.get("hcenter") === "true" ? "middle" : "start",
        edge: settings.get("vcenter") === "true" ? "middle" : "top",
    });
}

function drawShape(pen: Pen, item: Item, role: Role): void {
    const [, a, b, c, d, e] = item.numbers;
    const settings = attributesOf(item.braces[0]);
    const style = { role, dashed: Number(settings.get("dash")) > 0, filled: settings.get("fill") === "true" };
    if (item.type === "L") pen.line([[a, b], [c, d]], style);
    else if (item.type === "B") pen.rectangle([a, b], [c, d], { ...style, filled: false });
    // Degrees, against the clock.
    else if (item.type === "A") pen.arc([a, b], c, c, -d, -e, style);
    else if (item.type === "P") {
        const points = Array.from({ length: Math.floor((item.numbers.length - 2) / 2) }, (_, index): Point =>
            [item.numbers[2 + 2 * index], item.numbers[3 + 2 * index]]);
        if (points.length > 1) pen.line(points, style);
    }
}

function drawSymbol(pen: Pen, items: Item[], name: string, attributes: Map<string, string>, connections: Connections): void {
    // The symbol's own block says what its attributes are when the sheet does not.
    const block = items.find((item) => item.type === "K" && item.braces[0]) ?? items.find((item) => item.type === "G" && item.braces[0]);
    const template = attributesOf(attributesOf(block?.braces[0]).get("template"));
    const all = new Map([...template, ...attributes]);
    for (const item of items) {
        const [layer, x1, y1, x2, y2] = item.numbers;
        if (item.type === "T") drawText(pen, item, fill(item.braces[0] ?? "", name, all), "text");
        else if (item.type === "B" && layer === PIN_LAYER) connections.pin(pen.at([(x1 + x2) / 2, (y1 + y2) / 2]));
        else drawShape(pen, item, "part");
    }
}

const upright = (kind: TwoPinPart): Part => ({ kind, pins: [[0, -30], [0, 30]] });
const controlled = (kind: TwoPinPart): Part => ({ ...upright(kind), control: [[-40, -20], [-40, 20]] }) as Part;
const SWITCH: Part = { kind: "switch", pins: [[0, -30], [0, 30]], control: [[-40, 0], [-40, 20]] };
// Drawn with the source at the bottom, or at the top for the other polarity.
const N_PINS = [[20, -30], [-20, 0], [20, 30]] as const;
const P_PINS = [[20, 30], [-20, 0], [20, -30]] as const;
const BULK = [20, 0] as const;

/** The parts of Xschem's own library, where their pins are. */
const LIBRARY: Record<string, Part> = {
    res: upright("resistor"), res_ac: upright("resistor"), capa: upright("capacitor"), "capa-2": upright("polarized"),
    ind: upright("inductor"), diode: upright("diode"), zener: upright("zener"), led: upright("led"),
    parax_cap: { kind: "capacitor", pins: [[0, -10], [0, 10]] },
    vsource: upright("voltage"), vsource_pwl: upright("pulse"), vsource_arith: upright("voltage"), bsource: upright("voltage"),
    isource: upright("current"), isource_pwl: upright("current"), isource_arith: upright("current"), isource_table: upright("current"),
    ammeter: upright("current"), battery: upright("battery"), crystal: upright("crystal"),
    vcvs: controlled("controlledVoltage"), ccvs: upright("controlledVoltage"), vccs: controlled("controlledCurrent"), cccs: upright("controlledCurrent"),
    switch_ngspice: SWITCH, switch_v_xyce: SWITCH,
    npn: { kind: "npn", pins: N_PINS }, pnp: { kind: "pnp", pins: P_PINS },
    nmos: { kind: "nmos", pins: N_PINS }, nmos3: { kind: "nmos", pins: N_PINS }, nmos4: { kind: "nmos", pins: N_PINS, bulk: BULK },
    pmos: { kind: "pmos", pins: P_PINS }, pmos3: { kind: "pmos", pins: P_PINS }, pmos4: { kind: "pmos", pins: P_PINS, bulk: BULK },
    njfet: { kind: "njf", pins: N_PINS }, pjfet: { kind: "pjf", pins: P_PINS },
    gnd: { kind: "ground", pins: [[0, 0]], end: [0, 15] }, vdd: { kind: "power", pins: [[0, 0]], end: [0, -20] },
    ipin: { kind: "input", pins: [[0, 0]], end: [-20, 0] }, opin: { kind: "output", pins: [[0, 0]], end: [20, 0] },
    iopin: { kind: "output", pins: [[0, 0]], end: [20, 0] },
};

/** Where the name of a net goes, from its pin. */
const NET_NAME: Record<string, { at: Point; align: "start" | "middle" | "end"; edge: "middle" | "bottom" }> = {
    lab_pin: { at: [-4, 0], align: "end", edge: "middle" }, lab_wire: { at: [0, -2], align: "end", edge: "bottom" },
    lab_show: { at: [0, -2], align: "start", edge: "bottom" }, ipin: { at: [-22, 0], align: "end", edge: "middle" },
    opin: { at: [22, 0], align: "start", edge: "middle" }, iopin: { at: [22, 0], align: "start", edge: "middle" },
    vdd: { at: [0, -12], align: "middle", edge: "bottom" },
};

/** Library symbols that hold text for the simulator. */
const CODE = /^(code|code_shown|netlist|netlist_not_shown|simulator_commands|simulator_commands_shown|netlist_commands|param)$/;
/** Frames, buttons and probes, which are not part of the circuit. */
const FRAME = /^(title|title-\w+|launcher|spice_probe\w*|ngspice_probe|ngspice_get_\w+|scope\w*|architecture|use|package|verilog_\w+|noconn|intuitive_\w+)$/;

const inLibrary = (base: string) => base in LIBRARY || base in NET_NAME || CODE.test(base) || FRAME.test(base);

const SIZE = 11;

/** The name and value of a part, beside it, or above it when it lies on its side. */
function drawPartText(page: Pen, part: Part, { numbers: [x, y, quarters, flipped] }: Item, attributes: Map<string, string>): void {
    const value = attributes.get("value") ?? attributes.get("model") ?? attributes.get("FUNC") ?? "";
    const size = attributes.has("w") ? `${attributes.get("w")} / ${attributes.get("l") ?? ""}` : "";
    const lines = [attributes.get("name") ?? "", ...value.split("\n"), size].filter(Boolean);
    const isTransistor = part.pins.length === 3;
    if (quarters % 2 === 1) {
        page.text([x, y - (isTransistor ? 22 : 10)], lines, { size: SIZE, align: "middle", edge: "bottom" });
        return;
    }
    const side = isTransistor && Boolean(flipped) !== (quarters === 2) ? -1 : 1;
    // Above the middle of a transistor, where its fourth pin is.
    page.text([x + side * (isTransistor ? 24 : 15), isTransistor ? y - 2 : y], lines, {
        size: SIZE, align: side > 0 ? "start" : "end", edge: isTransistor ? "bottom" : "middle",
    });
}

function drawLibrarySymbol(page: Pen, matrix: Matrix, item: Item, attributes: Map<string, string>, connections: Connections): boolean {
    const pen = page.placed(matrix);
    const base = baseName(item.braces[0]);
    const part = LIBRARY[base];
    const net = NET_NAME[base];
    if (part) placePart(pen, part, connections);
    if (net) {
        connections.pin(pen.at([0, 0]));
        pen.text(net.at, attributes.get("lab") ?? "", { size: SIZE, align: net.align, edge: net.edge, role: "label" });
    } else if (CODE.test(base)) {
        pen.text([0, 0], [attributes.get("name") ?? "", ...(attributes.get("value") ?? "").trim().split("\n")], { size: SIZE, edge: "top" });
    } else if (part && base !== "gnd") drawPartText(page, part, item, attributes);
    return inLibrary(base);
}

function draw(content: string, files: ReadonlyMap<string, string>) {
    const pen = new Pen();
    const connections = new Connections();
    const symbols = new Map([...files].map(([name, text]) => [name, parse(text)]));
    const items = parse(content);
    for (const { type, numbers: [x1, y1, x2, y2], braces } of items) {
        if (type !== "N") continue;
        pen.line([[x1, y1], [x2, y2]], { role: attributesOf(braces[0]).get("bus") === "true" ? "bus" : "wire" });
        connections.wire([x1, y1], [x2, y2]);
    }
    for (const item of items) {
        if (item.type === "T") drawText(pen, item, item.braces[0] ?? "", "note");
        else if (item.type === "C") {
            const [x, y, quarters, flipped] = item.numbers;
            const name = item.braces[0];
            if (!name) continue;
            const attributes = attributesOf(item.braces[1]);
            const matrix = chain(translate(x, y), turn(quarters), scale(flipped ? -1 : 1, 1));
            const symbol = item.symbol ?? symbols.get(symbolFile(name) ?? "");
            if (symbol) drawSymbol(pen.placed(matrix), symbol, name, attributes, connections);
            else if (!drawLibrarySymbol(pen, matrix, item, attributes, connections)) {
                connections.symbolNotFound(name, [x, y], attributes.get("name"));
            }
        } else if (item.type === "B" && /\bflags="?[^"\n]*graph/.test(item.braces[0] ?? "")) {
            const [, left, top, right, bottom] = item.numbers;
            pen.rectangle([left, top], [right, bottom], { role: "note", dashed: true });
            pen.text([(left + right) / 2, (top + bottom) / 2], "Graph", { size: SIZE * 2, align: "middle", edge: "middle", role: "note" });
        } else if (/^[LBAP]$/.test(item.type)) drawShape(pen, item, "note");
    }
    connections.draw(pen, 10, baseName);
    return { shapes: pen.shapes, box: pen.box(), missing: connections.missing };
}

export const xschem: CircuitFormat = {
    matches: (content) => /^\s*v \{\s*xschem /.test(content),
    symbols: (content) => [...new Set(parse(content).flatMap((item) => {
        const name = item.type === "C" && !item.symbol ? symbolFile(item.braces[0] ?? "") : null;
        return name && !inLibrary(baseName(name)) ? [name] : [];
    }))],
    // Names start at a library folder, which can be the circuit's own or one above it.
    folders: () => [".", "..", "../..", "sym", "symbols"],
    draw,
};
