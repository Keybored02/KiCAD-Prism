/** The most triangles the page holds at once: about 200 MB of vertices. */
const MAX_TRIANGLES = 2_000_000;
const FLOATS = 9;

type Color = readonly [red: number, green: number, blue: number];
export type Point = readonly [x: number, y: number, z: number];

const PLAIN: Color = [0.55, 0.58, 0.64];

class Triangles {
    values = new Float32Array(1024 * FLOATS);
    count = 0;

    push(triangle: readonly number[]) {
        if ((this.count + 1) * FLOATS > this.values.length) {
            const larger = new Float32Array(this.values.length * 2);
            larger.set(this.values);
            this.values = larger;
        }
        this.values.set(triangle, this.count * FLOATS);
        this.count += 1;
    }
}

/** Triangles by colour, in millimetres and with Z up, as the converted STEP files are. */
export class TriangleMesh {
    private readonly groups = new Map<string, { color: Color; triangles: Triangles }>();
    private total = 0;

    add(a: Point, b: Point, c: Point, color: Color = PLAIN) {
        const values = [...a, ...b, ...c];
        if (!values.every(Number.isFinite)) throw new Error("This model has a point without coordinates.");
        this.total += 1;
        if (this.total > MAX_TRIANGLES) throw new Error("This model has too many triangles to show. Download it to open it.");
        const key = color.join();
        let group = this.groups.get(key);
        if (!group) this.groups.set(key, group = { color, triangles: new Triangles() });
        group.triangles.push(values);
    }

    get triangleCount() {
        return this.total;
    }

    /** The model as the 3D viewer reads it: a binary glTF, in metres, one part for each colour. */
    toGlb(): Blob {
        if (this.total === 0) throw new Error("This model has no surfaces to show.");
        const chunks: ArrayBuffer[] = [];
        const bufferViews: object[] = [];
        const accessors: object[] = [];
        const materials: object[] = [];
        const primitives: object[] = [];
        let byteLength = 0;
        const store = (data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, type: "VEC3" | "SCALAR", extent?: object) => {
            bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: data.byteLength });
            chunks.push(data.buffer);
            byteLength += data.byteLength;
            const count = type === "VEC3" ? data.length / 3 : data.length;
            accessors.push({ bufferView: accessors.length, componentType: data instanceof Uint32Array ? 5125 : 5126, count, type, ...extent });
            return accessors.length - 1;
        };
        for (const { color, triangles } of this.groups.values()) {
            const position = triangles.values.slice(0, triangles.count * FLOATS).map((value) => value / 1000);
            materials.push({ pbrMetallicRoughness: { baseColorFactor: [...color, 1], metallicFactor: 0.05, roughnessFactor: 0.72 } });
            primitives.push({
                attributes: { POSITION: store(position, "VEC3", extentOf(position)), NORMAL: store(normalsOf(position), "VEC3") },
                indices: store(Uint32Array.from({ length: position.length / 3 }, (_, index) => index), "SCALAR"),
                material: materials.length - 1,
            });
        }
        const json = new TextEncoder().encode(JSON.stringify({
            asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
            meshes: [{ primitives }], materials, accessors, bufferViews, buffers: [{ byteLength }],
        }));
        const padding = (4 - json.length % 4) % 4;
        const start = json.length + padding;
        const header = new Uint32Array([0x46546c67, 2, 12 + 8 + start + 8 + byteLength, start, 0x4e4f534a]);
        return new Blob([header, json, " ".repeat(padding), new Uint32Array([byteLength, 0x004e4942]), ...chunks], { type: "model/gltf-binary" });
    }
}

function extentOf(position: Float32Array) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let index = 0; index < position.length; index += 1) {
        const axis = index % 3;
        min[axis] = Math.min(min[axis], position[index]);
        max[axis] = Math.max(max[axis], position[index]);
    }
    return { min, max };
}

/** Each triangle is lit as a flat face: the files that carry normals often carry wrong ones. */
function normalsOf(position: Float32Array) {
    const normals = new Float32Array(position.length);
    for (let at = 0; at < position.length; at += FLOATS) {
        const edge = (corner: number, axis: number) => position[at + corner * 3 + axis] - position[at + axis];
        const x = edge(1, 1) * edge(2, 2) - edge(1, 2) * edge(2, 1);
        const y = edge(1, 2) * edge(2, 0) - edge(1, 0) * edge(2, 2);
        const z = edge(1, 0) * edge(2, 1) - edge(1, 1) * edge(2, 0);
        const size = Math.hypot(x, y, z);
        const normal = size > 0 ? [x / size, y / size, z / size] : [0, 0, 1];
        for (let corner = 0; corner < 3; corner += 1) normals.set(normal, at + corner * 3);
    }
    return normals;
}
