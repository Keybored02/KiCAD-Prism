import { addPolygon, movedOut } from "./polygon";
import { TriangleMesh, type Point } from "./triangle-mesh";

/** KiCad reads a WRL unit as 0.1 inch. */
const MILLIMETRES = 2.54;
/** Too little to see, in millimetres. */
const GAP = 0.01;

interface Value { numbers: number[]; nodes: VrmlNode[] }
interface VrmlNode { type: string; fields: Map<string, Value> }
type Place = (point: Point) => Point;

const isNumber = (token: string | undefined) => token !== undefined && /^[-+.\d]/.test(token);

/** The nodes of a VRML 2.0 file, with the ones used by name in every place that uses them. */
class VrmlReader {
    private readonly named = new Map<string, VrmlNode>();
    private readonly tokens: Iterator<RegExpExecArray>;
    private next: string | undefined;

    constructor(text: string) {
        this.tokens = text.matchAll(/#[^\r\n]*|"(?:[^"\\]|\\.)*"|[[\]{}]|[^\s,"#{}[\]]+/g);
        this.take();
    }

    /** All the nodes at the top of the file. */
    read(): VrmlNode[] {
        const value: Value = { numbers: [], nodes: [] };
        while (this.next !== undefined) this.readInto(value);
        return value.nodes;
    }

    private take(): string | undefined {
        const token = this.next;
        do this.next = this.tokens.next().value?.[0];
        while (this.next?.startsWith("#"));
        return token;
    }

    /** One item of a value: a number, a node, or a word that says nothing about the shape. */
    private readInto(value: Value) {
        const token = this.take();
        if (token === undefined || token === "}" || token === "{") throw new Error("This WRL file is not complete.");
        if (isNumber(token)) value.numbers.push(Number(token));
        else if (token === "[") {
            while (this.next !== "]") this.readInto(value);
            this.take();
        } else if (token === "DEF") {
            const name = this.take() ?? "";
            const node = this.readNode(this.take() ?? "");
            this.named.set(name, node);
            value.nodes.push(node);
        } else if (token === "USE") {
            const node = this.named.get(this.take() ?? "");
            if (node) value.nodes.push(node);
        } else if (this.next === "{") value.nodes.push(this.readNode(token));
    }

    private readNode(type: string): VrmlNode {
        const node: VrmlNode = { type, fields: new Map() };
        if (this.take() !== "{") throw new Error("This WRL file is not complete.");
        while (this.next !== "}") {
            const name = this.take() ?? "";
            const value: Value = { numbers: [], nodes: [] };
            this.readInto(value);
            while (isNumber(this.next)) value.numbers.push(Number(this.take()));
            node.fields.set(name, value);
        }
        this.take();
        return node;
    }
}

const numbers = (node: VrmlNode | undefined, field: string) => node?.fields.get(field)?.numbers ?? [];
const child = (node: VrmlNode | undefined, field: string) => node?.fields.get(field)?.nodes[0];

/** Turns a point by `angle` about an axis through the origin. */
function rotate([x, y, z]: Point, [ax = 0, ay = 0, az = 1, angle = 0]: number[], direction = 1): Point {
    const size = Math.hypot(ax, ay, az);
    if (!angle || !size) return [x, y, z];
    const [u, v, w] = [ax / size, ay / size, az / size];
    const cos = Math.cos(angle);
    const sin = Math.sin(angle) * direction;
    const along = (u * x + v * y + w * z) * (1 - cos);
    return [
        u * along + x * cos + (v * z - w * y) * sin,
        v * along + y * cos + (w * x - u * z) * sin,
        w * along + z * cos + (u * y - v * x) * sin,
    ];
}

function placeOf(transform: VrmlNode): Place {
    const [tx = 0, ty = 0, tz = 0] = numbers(transform, "translation");
    const [cx = 0, cy = 0, cz = 0] = numbers(transform, "center");
    const [sx = 1, sy = 1, sz = 1] = numbers(transform, "scale");
    const rotation = numbers(transform, "rotation");
    const stretch = numbers(transform, "scaleOrientation");
    return ([x, y, z]) => {
        const turned = rotate([x - cx, y - cy, z - cz], stretch, -1);
        const scaled = rotate([turned[0] * sx, turned[1] * sy, turned[2] * sz], stretch);
        const placed = rotate(scaled, rotation);
        return [placed[0] + cx + tx, placed[1] + cy + ty, placed[2] + cz + tz];
    };
}

interface Drawing {
    mesh: TriangleMesh;
    /**
     * The faces drawn so far, by their corners. Some programs write a face twice, once for each side and
     * in two colours. The viewer draws both sides of every face, so the second is moved out to its own side.
     */
    faces: Set<string>;
}

/** The faces of a shape, in the colour of its material. Colours of single corners are left out. */
function addShape({ mesh, faces: drawn }: Drawing, shape: VrmlNode, place: Place) {
    const faces = child(shape, "geometry");
    if (faces?.type !== "IndexedFaceSet") return;
    const [red, green, blue] = numbers(child(child(shape, "appearance"), "material"), "diffuseColor");
    const color = blue === undefined ? undefined : [red, green, blue] as const;
    const flat = numbers(child(faces, "coord"), "point");
    const points: Point[] = [];
    for (let at = 0; at + 2 < flat.length; at += 3) {
        const [x, y, z] = place([flat[at], flat[at + 1], flat[at + 2]]);
        points.push([x * MILLIMETRES, y * MILLIMETRES, z * MILLIMETRES]);
    }
    let corners: Point[] = [];
    for (const index of [...numbers(faces, "coordIndex"), -1]) {
        if (index < 0) {
            const face = corners.map((corner) => corner.join()).sort().join(" ");
            addPolygon(mesh, drawn.has(face) ? movedOut(corners, GAP) : corners, color);
            drawn.add(face);
            corners = [];
        } else if (points[index]) corners.push(points[index]);
        else throw new Error("This WRL file names a point it does not have.");
    }
}

function addNodes(drawing: Drawing, nodes: VrmlNode[], place: Place) {
    for (const node of nodes) {
        if (node.type === "Shape") {
            addShape(drawing, node, place);
            continue;
        }
        const own = node.type === "Transform" ? placeOf(node) : null;
        addNodes(drawing, node.fields.get("children")?.nodes ?? [], own ? (point) => place(own(point)) : place);
    }
}

/** A VRML 2.0 file, the format of KiCad's own WRL models. */
export function readWrl(bytes: Uint8Array): TriangleMesh {
    const text = new TextDecoder().decode(bytes);
    if (!/^\s*#VRML V2/.test(text)) {
        throw new Error(/^\s*#VRML V1/.test(text) ? "Only VRML 2.0 files can be shown. This one is VRML 1.0." : "This is not a WRL file.");
    }
    const mesh = new TriangleMesh();
    addNodes({ mesh, faces: new Set() }, new VrmlReader(text).read(), (point) => point);
    return mesh;
}
