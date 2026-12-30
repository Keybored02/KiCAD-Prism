import { addPolygon } from "./polygon";
import { TriangleMesh, type Point } from "./triangle-mesh";

/** An OBJ file, read as millimetres: the format does not say its unit. Its colours are in another file, and are left out. */
export function readObj(bytes: Uint8Array): TriangleMesh {
    const points: Point[] = [];
    const mesh = new TriangleMesh();
    const text = new TextDecoder().decode(bytes).replace(/\\\r?\n/g, " ");
    for (const line of text.split(/\r?\n/)) {
        const [word, ...rest] = line.trim().split(/\s+/);
        if (word === "v") {
            points.push([Number(rest[0]), Number(rest[1]), Number(rest[2])]);
        } else if (word === "f") {
            addPolygon(mesh, rest.map((corner) => {
                // Counted from 1, or back from the last point when negative.
                const index = Number.parseInt(corner, 10);
                const point = points[index < 0 ? points.length + index : index - 1];
                if (!point) throw new Error("This OBJ file names a point it does not have.");
                return point;
            }));
        }
    }
    return mesh;
}
