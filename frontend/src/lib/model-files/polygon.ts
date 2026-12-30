import type { Point, TriangleMesh } from "./triangle-mesh";

/** Twice the signed area of a triangle in the plane. */
const turn = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** The way a face looks: from there its corners go counter-clockwise. As long as twice its area. */
function normalOf(corners: Point[]): [number, number, number] {
    const normal: [number, number, number] = [0, 0, 0];
    corners.forEach((a, index) => {
        const b = corners[(index + 1) % corners.length];
        normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
        normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
        normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
    });
    return normal;
}

/** The face moved by `distance` to the side it looks at. */
export function movedOut(corners: Point[], distance: number): Point[] {
    const normal = normalOf(corners);
    const step = distance / (Math.hypot(...normal) || Infinity);
    return corners.map(([x, y, z]) => [x + normal[0] * step, y + normal[1] * step, z + normal[2] * step]);
}

/** The corners seen from the side they face, as points of a plane. */
function flatten(corners: Point[]): number[][] {
    const normal = normalOf(corners);
    const size = normal.map(Math.abs);
    const drop = size.indexOf(Math.max(...size));
    const [u, v] = [(drop + 1) % 3, (drop + 2) % 3];
    return corners.map((corner) => normal[drop] < 0 ? [corner[v], corner[u]] : [corner[u], corner[v]]);
}

function isEar(flat: number[][], left: number[], at: number): boolean {
    const [a, b, c] = [left.at(at - 1)!, left[at], left[(at + 1) % left.length]].map((index) => flat[index]);
    if (turn(a, b, c) <= 0) return false;
    // A hole is drawn as a cut to it and back, so a corner can be there twice.
    const isCorner = (point: number[]) => [a, b, c].some((corner) => corner[0] === point[0] && corner[1] === point[1]);
    return !left.some((index) => {
        const point = flat[index];
        return turn(a, b, point) >= 0 && turn(b, c, point) >= 0 && turn(c, a, point) >= 0 && !isCorner(point);
    });
}

/** Adds a flat face of any number of corners, which may have notches. */
export function addPolygon(mesh: TriangleMesh, corners: Point[], color?: Parameters<TriangleMesh["add"]>[3]) {
    if (corners.length < 3) return;
    if (corners.length === 3) {
        mesh.add(corners[0], corners[1], corners[2], color);
        return;
    }
    const flat = flatten(corners);
    const left = corners.map((_, index) => index);
    while (left.length > 3) {
        // A face that crosses itself can run out of ears: any corner then keeps the rest of it on screen.
        const ear = Math.max(0, left.findIndex((_, at) => isEar(flat, left, at)));
        mesh.add(corners[left.at(ear - 1)!], corners[left[ear]], corners[left[(ear + 1) % left.length]], color);
        left.splice(ear, 1);
    }
    mesh.add(corners[left[0]], corners[left[1]], corners[left[2]], color);
}
