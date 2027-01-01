/**
 * Drawings of the usual parts, for a circuit whose symbols are not in the repository.
 *
 * A simulator's own symbol library is not part of a project, and is not ours
 * to ship. Each part is drawn between the points where its pins are, so one
 * drawing serves every format, whatever its grid.
 */

import type { Connections } from "./connections";
import type { Pen, Point } from "./drawing";

export type TwoPinPart =
    | "resistor" | "capacitor" | "polarized" | "inductor" | "diode" | "zener" | "schottky" | "led" | "varactor"
    | "voltage" | "sine" | "pulse" | "current" | "controlledVoltage" | "controlledCurrent" | "battery" | "fuse" | "crystal"
    | "switch";
export type Transistor = "npn" | "pnp" | "nmos" | "pmos" | "njf" | "pjf";

export type Part =
    | { kind: TwoPinPart; pins: readonly [first: Point, second: Point]; control?: readonly [Point, Point] }
    | { kind: Transistor; pins: readonly [top: Point, control: Point, source: Point]; bulk?: Point }
    | { kind: "opamp"; pins: readonly [plus: Point, minus: Point, output: Point]; supply?: readonly Point[] }
    | { kind: "ground" | "power"; pins: readonly [Point]; end: Point }
    | { kind: "input" | "output"; pins: readonly [Point]; end: Point };

/** A pen on which `from` is (0, 0) and `to` is (length, 0). */
function between(pen: Pen, from: Point, to: Point, length: number): Pen {
    const [x, y] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
    return pen.placed([x, y, -y, x, from[0], from[1]]);
}

/** Everywhere a wire can reach `part`. */
export function pinsOf(part: Part): readonly Point[] {
    if ("control" in part && part.control) return [...part.pins, ...part.control];
    if ("bulk" in part && part.bulk) return [...part.pins, part.bulk];
    if ("supply" in part && part.supply) return [...part.pins, ...part.supply];
    return part.pins;
}

/** Draws a part of a library, and tells `connections` where its pins are. */
export function placePart(pen: Pen, part: Part, connections: Connections): void {
    drawPart(pen, part);
    const pins = pinsOf(part);
    const middle = pen.at([0, 1].map((axis) => pins.reduce((sum, pin) => sum + pin[axis], 0) / pins.length) as [number, number]);
    for (const pin of pins) connections.pin(pen.at(pin), pins.length > 1 ? middle : undefined);
}

export function drawPart(pen: Pen, part: Part): void {
    switch (part.kind) {
        case "npn": case "pnp": case "nmos": case "pmos": case "njf": case "pjf":
            return drawTransistor(pen, part.kind, part.pins, part.bulk);
        case "opamp":
            return drawOpamp(pen, part.pins, part.supply ?? []);
        case "ground": case "power":
            return drawSupply(between(pen, part.pins[0], part.end, 3), part.kind);
        case "input": case "output":
            return drawPort(between(pen, part.pins[0], part.end, 6), part.kind);
        default:
            if (part.control) for (const pin of part.control) pen.line([pin, nearest(part.pins, pin)], { dashed: true });
            return drawTwoPins(between(pen, part.pins[0], part.pins[1], 10), part.kind);
    }
}

function nearest(points: readonly Point[], [x, y]: Point): Point {
    return points.reduce((best, point) =>
        Math.hypot(point[0] - x, point[1] - y) < Math.hypot(best[0] - x, best[1] - y) ? point : best);
}

/** The pins are at (0, 0) and (10, 0). */
function drawTwoPins(pen: Pen, kind: TwoPinPart): void {
    const leads = (start: number, end: number) => {
        pen.line([[0, 0], [start, 0]], { role: "pin" });
        pen.line([[end, 0], [10, 0]], { role: "pin" });
    };
    switch (kind) {
        case "resistor":
            leads(2, 8);
            return pen.line([[2, 0], [2.5, -1], [3.5, 1], [4.5, -1], [5.5, 1], [6.5, -1], [7.5, 1], [8, 0]]);
        case "capacitor": case "polarized":
            leads(4.5, 5.5);
            pen.line([[4.5, -1.8], [4.5, 1.8]]);
            if (kind === "capacitor") return pen.line([[5.5, -1.8], [5.5, 1.8]]);
            pen.arc([8, 0], 2.5, 2.5, 134, 92);
            return drawSign(pen, [3.4, -1.3], 0.5, true);
        case "inductor":
            leads(2, 8);
            for (const x of [2.75, 4.25, 5.75, 7.25]) pen.arc([x, 0], 0.75, 0.9, 180, 180);
            return;
        case "diode": case "zener": case "schottky": case "led": case "varactor":
            return drawDiode(pen, kind, leads);
        case "battery":
            leads(4, 6);
            for (const [x, half] of [[4, 1.8], [4.7, 0.9], [5.3, 1.8], [6, 0.9]]) pen.line([[x, -half], [x, half]]);
            return;
        case "fuse":
            leads(3, 7);
            pen.rectangle([3, -0.8], [7, 0.8]);
            return pen.line([[3, 0], [7, 0]]);
        case "crystal":
            leads(4, 6);
            for (const x of [4, 6]) pen.line([[x, -1.4], [x, 1.4]]);
            return pen.rectangle([4.5, -1.4], [5.5, 1.4]);
        case "switch":
            leads(3, 7);
            return pen.line([[3, 0], [6.8, -1.6]]);
        default:
            return drawSource(pen, kind, leads);
    }
}

function drawDiode(pen: Pen, kind: "diode" | "zener" | "schottky" | "led" | "varactor", leads: (start: number, end: number) => void): void {
    leads(3.8, kind === "varactor" ? 6.9 : 6.2);
    pen.polygon([[3.8, -1.4], [6.2, 0], [3.8, 1.4]], { filled: kind !== "led" });
    if (kind === "zener") pen.line([[5.7, -1.9], [6.2, -1.4], [6.2, 1.4], [6.7, 1.9]]);
    else if (kind === "schottky") pen.line([[5.7, -0.9], [5.7, -1.4], [6.2, -1.4], [6.2, 1.4], [6.7, 1.4], [6.7, 0.9]]);
    else pen.line([[6.2, -1.4], [6.2, 1.4]]);
    if (kind === "varactor") pen.line([[6.9, -1.4], [6.9, 1.4]]);
    if (kind === "led") {
        for (const x of [4.6, 5.8]) drawArrow(pen, [x, -1.7], [x + 1, -3.1], 0.6);
    }
}

function drawSource(
    pen: Pen,
    kind: "voltage" | "sine" | "pulse" | "current" | "controlledVoltage" | "controlledCurrent",
    leads: (start: number, end: number) => void,
): void {
    leads(2.4, 7.6);
    if (kind.startsWith("controlled")) pen.polygon([[2.4, 0], [5, -2.6], [7.6, 0], [5, 2.6]]);
    else pen.circle([5, 0], 2.6);
    if (kind === "current" || kind === "controlledCurrent") return drawArrow(pen, [3.4, 0], [6.6, 0], 0.9);
    drawSign(pen, [3.5, 0], 0.5, true);
    if (kind === "sine") {
        pen.arc([5.3, -0.6], 0.6, 0.6, -90, 180);
        return pen.arc([5.3, 0.6], 0.6, 0.6, 270, -180);
    }
    if (kind === "pulse") return pen.line([[5.8, -1.3], [5.8, -0.5], [4.8, -0.5], [4.8, 0.5], [5.8, 0.5], [5.8, 1.3]]);
    drawSign(pen, [6.6, 0], 0.5, false);
}

/** A plus, or a minus that lies across the part. */
function drawSign(pen: Pen, [x, y]: Point, half: number, plus: boolean): void {
    pen.line([[x, y - half], [x, y + half]]);
    if (plus) pen.line([[x - half, y], [x + half, y]]);
}

function drawArrow(pen: Pen, from: Point, to: Point, size: number): void {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const [x, y] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
    const back: Point = [to[0] - x * size, to[1] - y * size];
    pen.line([from, back]);
    pen.polygon([to, [back[0] - y * size * 0.45, back[1] + x * size * 0.45], [back[0] + y * size * 0.45, back[1] - x * size * 0.45]], { filled: true });
}

/** Drawn with the top pin (collector, drain) at (0, -5), the bottom one at (0, 5) and the control pin on the left. */
function drawTransistor(pen: Pen, kind: Transistor, [top, control, bottom]: readonly [Point, Point, Point], bulk?: Point): void {
    const unit = Math.hypot(bottom[0] - top[0], bottom[1] - top[1]) / 10;
    const down: Point = [(bottom[0] - top[0]) / 10, (bottom[1] - top[1]) / 10];
    const middle: Point = [(top[0] + bottom[0]) / 2, (top[1] + bottom[1]) / 2];
    const side = Math.sign((middle[0] - control[0]) * down[1] - (middle[1] - control[1]) * down[0]) || 1;
    const right: Point = [side * down[1], -side * down[0]];
    const local = ([x, y]: Point): Point => {
        const [dx, dy] = [x - middle[0], y - middle[1]];
        return [(dx * right[0] + dy * right[1]) / unit ** 2, (dx * down[0] + dy * down[1]) / unit ** 2];
    };
    const part = pen.placed([right[0], right[1], down[0], down[1], middle[0], middle[1]]);
    const [controlX, controlY] = local(control);
    if (kind === "npn" || kind === "pnp") {
        part.line([[controlX, controlY], [-3, controlY]], { role: "pin" });
        part.line([[-3, Math.min(-2, controlY)], [-3, Math.max(2, controlY)]]);
        part.line([[-3, -0.8], [0, -2.8]]);
        part.line([[0, -2.8], [0, -5]], { role: "pin" });
        if (kind === "npn") drawArrow(part, [-3, 0.8], [0, 2.8], 1.2);
        else {
            part.line([[0, 2.8], [-3, 0.8]]);
            drawArrow(part, [-0.8, 2.267], [-2.4, 1.2], 1.2);
        }
        return part.line([[0, 2.8], [0, 5]], { role: "pin" });
    }
    const channel = -2.6;
    const gate = kind === "njf" || kind === "pjf" ? channel : -3.4;
    const inwards = kind === "nmos" || kind === "njf";
    part.line([[0, -5], [0, -1.6], [channel, -1.6]]);
    part.line([[0, 5], [0, 1.6], [channel, 1.6]]);
    if (gate === channel) {
        part.line([[channel, -2.2], [channel, 2.2]]);
        if (inwards) return drawArrow(part, [controlX, controlY], [channel, controlY], 1.2);
        part.line([[controlX, controlY], [channel, controlY]]);
        return drawArrow(part, [channel, controlY], [channel - 1.4, controlY], 1.2);
    }
    for (const y of [-1.6, 0, 1.6]) part.line([[channel, y - 0.6], [channel, y + 0.6]]);
    part.line([[gate, Math.min(-1.9, controlY)], [gate, Math.max(1.9, controlY)]]);
    part.line([[controlX, controlY], [gate, controlY]], { role: "pin" });
    const body = bulk ? local(bulk) : null;
    if (inwards) drawArrow(part, [0, 0], [channel, 0], 1.1);
    else drawArrow(part, [channel, 0], [0, 0], 1.1);
    part.line(body ? [[0, 0], body] : [[0, 0], [0, 1.6]]);
}

function drawOpamp(pen: Pen, [plus, minus, output]: readonly [Point, Point, Point], supply: readonly Point[]): void {
    const start: Point = [(plus[0] + minus[0]) / 2, (plus[1] + minus[1]) / 2];
    // The inputs are on the line x = 0 and the output is at (10, 0).
    const part = between(pen, start, output, 10);
    const reach = Math.hypot(output[0] - start[0], output[1] - start[1]) / 10;
    const [x, y] = [(output[0] - start[0]) / (10 * reach), (output[1] - start[1]) / (10 * reach)];
    const local = (point: Point): Point => {
        const [dx, dy] = [(point[0] - start[0]) / reach, (point[1] - start[1]) / reach];
        return [dx * x + dy * y, dy * x - dx * y];
    };
    const half = Math.max(Math.abs(local(plus)[1]) * 1.9, 2.5);
    const [back, tip] = [1.6, 8.4];
    part.polygon([[back, -half], [tip, 0], [back, half]]);
    part.line([[tip, 0], [10, 0]], { role: "pin" });
    for (const [pin, isPlus] of [[plus, true], [minus, false]] as const) {
        const [, across] = local(pin);
        part.line([[0, across], [back, across]], { role: "pin" });
        part.line([[back + 0.4, across], [back + 1.4, across]]);
        if (isPlus) part.line([[back + 0.9, across - 0.5], [back + 0.9, across + 0.5]]);
    }
    for (const pin of supply) {
        const [along, across] = local(pin);
        const edge = (half * (tip - along)) / (tip - back);
        part.line([[along, across], [along, Math.sign(across) * Math.min(edge, Math.abs(across))]], { role: "pin" });
    }
}

/** From the pin at (0, 0) towards (3, 0). */
function drawSupply(pen: Pen, kind: "ground" | "power"): void {
    pen.line([[0, 0], [1.4, 0]], { role: "pin" });
    if (kind === "power") return pen.line([[1.4, -1.2], [1.4, 1.2]]);
    for (const [x, half] of [[1.4, 1.2], [2, 0.75], [2.6, 0.3]]) pen.line([[x, -half], [x, half]]);
}

/** A flag from the pin at (0, 0) towards (6, 0), pointing the way the signal goes. */
function drawPort(pen: Pen, kind: "input" | "output"): void {
    pen.line([[0, 0], [1.5, 0]], { role: "pin" });
    pen.polygon(kind === "input"
        ? [[1.5, 0], [2.5, -1], [5.5, -1], [5.5, 1], [2.5, 1]]
        : [[1.5, -1], [4.5, -1], [5.5, 0], [4.5, 1], [1.5, 1]]);
}
