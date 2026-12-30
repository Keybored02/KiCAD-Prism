/**
 * A circuit as lines and texts, whatever program drew it.
 *
 * Each format is read into this, in the units of its own file and with Y
 * going down, so one component can draw them all.
 */

export type Point = readonly [x: number, y: number];

/** What a shape stands for, which decides its colour and line width. */
export type Role = "wire" | "bus" | "part" | "pin" | "label" | "text" | "note";

export interface PathShape {
    kind: "path";
    d: string;
    role: Role;
    dashed?: boolean;
    filled?: boolean;
}

export interface TextShape {
    kind: "text";
    x: number;
    y: number;
    lines: string[];
    /** The height of a line. */
    size: number;
    /** Reads upwards instead of to the right. */
    upwards: boolean;
    align: "start" | "middle" | "end";
    /** Which edge of the text is at `y`. */
    edge: "top" | "middle" | "bottom";
    role: Role;
}

export type Shape = PathShape | TextShape;

export interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface Drawing {
    shapes: Shape[];
    box: Box;
    /** The symbols that were not found, shown as a box with their name. */
    missing: string[];
}

/** Maps `(x, y)` to `(a x + c y + e, b x + d y + f)`. */
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
export const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scale = (x: number, y: number): Matrix => [x, 0, 0, y, 0, 0];

/** A turn by quarters, from the X axis towards the Y axis. */
export function turn(quarters: number): Matrix {
    const cos = [1, 0, -1, 0][((quarters % 4) + 4) % 4];
    const sin = [0, 1, 0, -1][((quarters % 4) + 4) % 4];
    return [cos, sin, -sin, cos, 0, 0];
}

/** The matrix that applies the last of `matrices` first. */
export function chain(...matrices: Matrix[]): Matrix {
    return matrices.reduce(([a, b, c, d, e, f], [g, h, i, j, k, l]) => [
        a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f,
    ]);
}

const FLIPPED = { start: "end", middle: "middle", end: "start", top: "bottom", bottom: "top" } as const;

interface LineStyle {
    role?: Role;
    dashed?: boolean;
    filled?: boolean;
}

export interface TextStyle {
    size: number;
    role?: Role;
    align?: TextShape["align"];
    edge?: TextShape["edge"];
    /** Quarter turns, as in `turn`. */
    quarters?: number;
}

/** Adds shapes to a drawing, placed by a matrix that only turns, mirrors, scales evenly and moves. */
export class Pen {
    readonly shapes: Shape[];
    private readonly bounds: { left: number; top: number; right: number; bottom: number };
    private readonly matrix: Matrix;

    constructor(matrix: Matrix = IDENTITY, parent?: Pen) {
        this.matrix = matrix;
        this.shapes = parent?.shapes ?? [];
        this.bounds = parent?.bounds ?? { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    }

    /** A pen for the same drawing whose coordinates `matrix` maps to this one's. */
    placed(matrix: Matrix): Pen {
        return new Pen(chain(this.matrix, matrix), this);
    }

    /** `point` in the units of the drawing. */
    at([x, y]: Point): Point {
        const [a, b, c, d, e, f] = this.matrix;
        return [a * x + c * y + e, b * x + d * y + f];
    }

    line(points: readonly Point[], style: LineStyle = {}): void {
        this.path(points.map((point, index) => [index === 0 ? "M" : "L", point]), style);
    }

    polygon(points: readonly Point[], style: LineStyle = {}): void {
        this.path([...points.map((point, index): [string, Point] => [index === 0 ? "M" : "L", point]), ["Z"]], style);
    }

    rectangle([x1, y1]: Point, [x2, y2]: Point, style?: LineStyle): void {
        this.polygon([[x1, y1], [x2, y1], [x2, y2], [x1, y2]], style);
    }

    circle([x, y]: Point, radius: number, style: LineStyle = {}): void {
        const size = this.length(radius);
        const [left, right] = [this.at([x - radius, y]), this.at([x + radius, y])];
        this.include([x - radius, y - radius], [x + radius, y + radius]);
        const arc = `A${round(size)} ${round(size)} 0 1 0`;
        this.add(`M${pair(left)}${arc} ${pair(right)}${arc} ${pair(left)}Z`, style);
    }

    /** Part of an ellipse with radii `rx` and `ry`, in degrees from the X axis towards the Y axis. */
    arc([x, y]: Point, rx: number, ry: number, start: number, sweep: number, style: LineStyle = {}): void {
        if (Math.abs(sweep) >= 360 && rx === ry) return this.circle([x, y], rx, style);
        const steps = Math.max(2, Math.ceil(Math.abs(sweep) / 6));
        this.line(Array.from({ length: steps + 1 }, (_, index): Point => {
            const angle = ((start + (sweep * index) / steps) * Math.PI) / 180;
            return [x + rx * Math.cos(angle), y + ry * Math.sin(angle)];
        }), style);
    }

    /** SVG path commands with absolute coordinates. */
    path(commands: ReadonlyArray<readonly [command: string, ...points: Point[]]>, style: LineStyle = {}): void {
        this.include(...commands.flatMap(([, ...points]) => points));
        this.add(commands.map(([command, ...points]) =>
            command + points.map((point) => pair(this.at(point))).join(" ")).join(""), style);
    }

    /** Text always reads to the right or upwards, so turning or mirroring it only moves it to another side of `at`. */
    text(at: Point, content: string | string[], style: TextStyle): void {
        const lines = (Array.isArray(content) ? content : content.split("\n")).map((line) => line.trimEnd());
        if (!lines.some(Boolean)) return;
        const [a, b, c, d] = chain(this.matrix, turn(style.quarters ?? 0));
        const upwards = Math.abs(b) > Math.abs(a);
        const backwards = upwards ? b > 0 : a < 0;
        const upsideDown = upwards ? c < 0 : d < 0;
        const [x, y] = this.at(at);
        const size = this.length(style.size);
        const align = style.align ?? "start";
        const edge = style.edge ?? "bottom";
        const shape: TextShape = {
            kind: "text", x, y, lines, size, upwards, role: style.role ?? "text",
            align: backwards ? FLIPPED[align] : align,
            edge: upsideDown ? FLIPPED[edge] : edge,
        };
        this.shapes.push(shape);
        this.includeText(shape);
    }

    /** The size of the drawing, with a margin. */
    box(): Box {
        const { left, top, right, bottom } = this.bounds;
        if (left > right) return { x: 0, y: 0, width: 1, height: 1 };
        const margin = Math.max(right - left, bottom - top, 1) * 0.03;
        return { x: left - margin, y: top - margin, width: right - left + 2 * margin, height: bottom - top + 2 * margin };
    }

    private length(value: number): number {
        return value * Math.hypot(this.matrix[0], this.matrix[1]);
    }

    private add(d: string, { role = "part", dashed, filled }: LineStyle): void {
        this.shapes.push({ kind: "path", d, role, ...(dashed && { dashed }), ...(filled && { filled }) });
    }

    private include(...points: Point[]): void {
        for (const point of points) this.grow(this.at(point));
    }

    private includeText({ x, y, lines, size, upwards, align, edge }: TextShape): void {
        const width = Math.max(...lines.map((line) => line.length)) * size * 0.55;
        const height = lines.length * size;
        const along = { start: 0, middle: -width / 2, end: -width }[align];
        const across = { top: 0, middle: -height / 2, bottom: -height }[edge];
        if (upwards) {
            this.grow([x + across, y - along]);
            this.grow([x + across + height, y - along - width]);
        } else {
            this.grow([x + along, y + across]);
            this.grow([x + along + width, y + across + height]);
        }
    }

    private grow([x, y]: Point): void {
        this.bounds.left = Math.min(this.bounds.left, x);
        this.bounds.right = Math.max(this.bounds.right, x);
        this.bounds.top = Math.min(this.bounds.top, y);
        this.bounds.bottom = Math.max(this.bounds.bottom, y);
    }
}

const round = (value: number) => Math.round(value * 100) / 100;
const pair = ([x, y]: Point) => `${round(x)} ${round(y)}`;
