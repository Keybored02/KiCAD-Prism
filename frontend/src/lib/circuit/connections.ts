import type { Pen, Point } from "./drawing";

type Wire = readonly [Point, Point];

export interface UnknownSymbol {
    name: string;
    /** Where the circuit places it. */
    at: Point;
    /** Its reference, such as `U1`, when the circuit does not say where to write it. */
    reference?: string;
}

/** What meets where on a page: dots at junctions, and boxes for the symbols that were not found. */
export class Connections {
    private readonly wires: Wire[] = [];
    /** The middle of the part each pin is on, when it was given. */
    private readonly pins = new Map<string, Point | undefined>();
    private readonly unknown: UnknownSymbol[] = [];

    wire(from: Point, to: Point): void {
        this.wires.push([from, to]);
    }

    pin(at: Point, part?: Point): void {
        if (part || !this.pins.has(key(at))) this.pins.set(key(at), part);
    }

    symbolNotFound(name: string, at: Point, reference?: string): void {
        this.unknown.push({ name, at, reference });
    }

    get missing(): string[] {
        return [...new Set(this.unknown.map((symbol) => symbol.name))];
    }

    /** Draws on `page`, on which the wires were given; `grid` is the usual distance between two pins of a part. */
    draw(page: Pen, grid: number, label: (name: string) => string = (name) => name): void {
        const ends = this.wireEnds();
        for (const { at, count } of ends) {
            if (count > 2 || this.wires.some((wire) => liesInside(at, wire))) {
                page.circle(at, grid / 5, { role: "wire", filled: true });
            }
        }
        const boxes = this.unknown.map((symbol) => ({ ...symbol, ends: [] as Point[] }));
        const loose = new Set<string>();
        for (const { at, count } of boxes.length > 0 ? ends : []) {
            if (count === 1 && !this.pins.has(key(at)) && !this.wires.some((wire) => liesInside(at, wire))) loose.add(key(at));
        }
        for (const wire of loose.size > 0 ? this.wires : []) {
            const near = wire.flatMap((at) => {
                if (!loose.has(key(at))) return [];
                const box = boxes.reduce((best, other) => distance(other.at, at) < distance(best.at, at) ? other : best);
                return [{ at, box, away: distance(box.at, at) }];
            }).sort((a, b) => a.away - b.away);
            // The other end of a wire that is loose at both goes nowhere.
            if (near[0]?.away < 20 * grid) near[0].box.ends.push(near[0].at);
        }
        for (const { name, at, reference, ends: found } of boxes) {
            drawBox(page, grid, reference ? [reference, label(name)] : label(name), found.length > 1 ? found : [at, ...found]);
        }
    }

    private wireEnds() {
        const ends = new Map<string, { at: Point; count: number }>();
        for (const at of this.wires.flat()) {
            const end = ends.get(key(at)) ?? { at, count: 0 };
            end.count += 1;
            ends.set(key(at), end);
        }
        return [...ends.values()];
    }
}

/** A box through the loose ends of the wires around a symbol, which is where its pins are. */
function drawBox(page: Pen, grid: number, name: string | string[], ends: Point[]): void {
    const sides = [0, 1].map((axis) => {
        const [low, high] = [Math.min(...ends.map((end) => end[axis])), Math.max(...ends.map((end) => end[axis]))];
        const extra = Math.max(0, 4 * grid - (high - low)) / 2;
        return [low - extra, high + extra];
    });
    const [[left, right], [top, bottom]] = sides;
    page.rectangle([left, top], [right, bottom], { dashed: true, role: "note" });
    page.text([(left + right) / 2, (top + bottom) / 2], name, { size: grid * 1.2, align: "middle", edge: "middle", role: "note" });
}

const key = ([x, y]: Point) => `${Math.round(x)},${Math.round(y)}`;
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Whether `point` is on the wire and is not one of its ends. */
function liesInside([x, y]: Point, [[x1, y1], [x2, y2]]: Wire): boolean {
    if ((x2 - x1) * (y - y1) !== (y2 - y1) * (x - x1)) return false;
    const along = (x - x1) * (x2 - x1) + (y - y1) * (y2 - y1);
    return along > 0 && along < (x2 - x1) ** 2 + (y2 - y1) ** 2;
}
