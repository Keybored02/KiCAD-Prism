import { TriangleMesh, type Point } from "./triangle-mesh";

const HEADER = 84;
const TRIANGLE = 50;

function readBinary(bytes: Uint8Array, count: number): TriangleMesh {
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    const mesh = new TriangleMesh();
    const corner = (at: number): Point => [view.getFloat32(at, true), view.getFloat32(at + 4, true), view.getFloat32(at + 8, true)];
    for (let index = 0; index < count; index += 1) {
        // The first 12 bytes are the normal.
        const at = HEADER + index * TRIANGLE + 12;
        mesh.add(corner(at), corner(at + 12), corner(at + 24));
    }
    return mesh;
}

/** An STL file, text or binary, read as millimetres: the format does not say its unit. */
export function readStl(bytes: Uint8Array): TriangleMesh {
    if (bytes.length >= HEADER) {
        const count = new DataView(bytes.buffer, bytes.byteOffset).getUint32(80, true);
        // Some binary files also begin with "solid", so the size decides.
        if (HEADER + count * TRIANGLE <= bytes.length && count > 0) return readBinary(bytes, count);
    }
    const text = new TextDecoder().decode(bytes);
    if (!/^\s*solid\b/i.test(text)) throw new Error("This is not an STL file, or it is not complete.");
    const mesh = new TriangleMesh();
    let corners: Point[] = [];
    for (const [, x, y, z] of text.matchAll(/\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)) {
        corners.push([Number(x), Number(y), Number(z)]);
        if (corners.length < 3) continue;
        mesh.add(corners[0], corners[1], corners[2]);
        corners = [];
    }
    return mesh;
}
