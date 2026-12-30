// @vitest-environment jsdom
import { deflateRawSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { modelToGlb } from "./index";

const bytesOf = (content: string | Uint8Array) => new Uint8Array(typeof content === "string" ? new TextEncoder().encode(content) : content);

/** Reads the model back: its colours, and its triangles in millimetres. */
async function convert(name: string, content: string | Uint8Array) {
    const blob = await modelToGlb(name, bytesOf(content));
    const glb = await new Promise<ArrayBuffer>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.readAsArrayBuffer(blob);
    });
    const view = new DataView(glb);
    expect(view.getUint32(8, true)).toBe(glb.byteLength);
    const jsonLength = view.getUint32(12, true);
    const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLength)));
    const vectors = (accessor: number, scale: number) => {
        const { bufferView, count } = gltf.accessors[accessor];
        const values = new Float32Array(glb.slice(28 + jsonLength + gltf.bufferViews[bufferView].byteOffset).slice(0, count * 12));
        return Array.from({ length: count }, (_, index) => Array.from(values.slice(index * 3, index * 3 + 3), (value) => Math.round(value * scale * 1000) / 1000 + 0));
    };
    const { primitives } = gltf.meshes[0];
    return {
        colors: gltf.materials.map((material: { pbrMetallicRoughness: { baseColorFactor: number[] } }) => material.pbrMetallicRoughness.baseColorFactor.slice(0, 3)),
        points: primitives.flatMap((part: { attributes: { POSITION: number } }) => vectors(part.attributes.POSITION, 1000)),
        normals: primitives.flatMap((part: { attributes: { NORMAL: number } }) => vectors(part.attributes.NORMAL, 1)),
    };
}

const TRIANGLE = [[0, 0, 0], [10, 0, 0], [0, 20, 0]];

function area(points: number[][]) {
    let total = 0;
    for (let at = 0; at < points.length; at += 3) {
        const [a, b, c] = points.slice(at, at + 3);
        total += ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    }
    return total;
}

function binaryStl() {
    const file = new DataView(new ArrayBuffer(84 + 50));
    new Uint8Array(file.buffer).set(new TextEncoder().encode("solid made by a CAD program"));
    file.setUint32(80, 1, true);
    TRIANGLE.flat().forEach((value, index) => file.setFloat32(96 + index * 4, value, true));
    return new Uint8Array(file.buffer);
}

/** A ZIP with its files packed, as 3MF writers do; `long` in the 64-bit form. */
function zip(files: Record<string, string>, long = false) {
    const parts: Uint8Array[] = [];
    const list: Uint8Array[] = [];
    let at = 0;
    for (const [path, content] of Object.entries(files)) {
        const name = new TextEncoder().encode(path);
        const packed = deflateRawSync(content);
        const local = new DataView(new ArrayBuffer(30));
        local.setUint32(0, 0x04034b50, true);
        local.setUint16(26, name.length, true);
        const entry = new DataView(new ArrayBuffer(46));
        entry.setUint32(0, 0x02014b50, true);
        entry.setUint16(10, 8, true);
        entry.setUint32(20, packed.length, true);
        entry.setUint16(28, name.length, true);
        entry.setUint32(42, at, true);
        const extra = new DataView(new ArrayBuffer(long ? 28 : 0));
        if (long) {
            for (const field of [20, 24, 42]) entry.setUint32(field, 0xffffffff, true);
            entry.setUint16(30, 28, true);
            extra.setUint16(0, 1, true);
            extra.setUint16(2, 24, true);
            [content.length, packed.length, at].forEach((value, index) => extra.setBigUint64(4 + index * 8, BigInt(value), true));
        }
        parts.push(new Uint8Array(local.buffer), name, packed);
        list.push(new Uint8Array(entry.buffer), name, new Uint8Array(extra.buffer));
        at += 30 + name.length + packed.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(10, Object.keys(files).length, true);
    end.setUint32(16, long ? 0xffffffff : at, true);
    const longEnd = new DataView(new ArrayBuffer(long ? 56 + 20 : 0));
    if (long) {
        longEnd.setUint32(0, 0x06064b50, true);
        longEnd.setBigUint64(48, BigInt(at), true);
        longEnd.setUint32(56, 0x07064b50, true);
        longEnd.setBigUint64(64, BigInt(at + list.reduce((sum, part) => sum + part.length, 0)), true);
    }
    return new Uint8Array(Buffer.concat([...parts, ...list, new Uint8Array(longEnd.buffer), new Uint8Array(end.buffer)]));
}

describe("3D models turned into glTF", () => {
    it("reads binary STL, also when its header says solid", async () => {
        const model = await convert("part.STL", binaryStl());
        expect(model.points).toEqual(TRIANGLE);
        expect(model.normals).toEqual([[0, 0, 1], [0, 0, 1], [0, 0, 1]]);
    });

    it("reads text STL", async () => {
        const corners = TRIANGLE.map((point) => `vertex ${point.join(" ")}`).join("\n");
        expect((await convert("part.stl", `solid part\nfacet normal 0 0 1\nouter loop\n${corners}\nendloop\nendfacet\nendsolid`)).points).toEqual(TRIANGLE);
    });

    it("reads OBJ faces, counted from the start or from the end", async () => {
        const points = "v 0 0 0\nv 10 0 0\nv 0 20 0\n";
        expect((await convert("part.obj", `${points}f 1/1/1 2/2/2 3/3/3`)).points).toEqual(TRIANGLE);
        expect((await convert("part.obj", `${points}f -3 -2 \\\n-1`)).points).toEqual(TRIANGLE);
        await expect(convert("part.obj", `${points}f 1 2 4`)).rejects.toThrow("names a point it does not have");
    });

    it("cuts a face with a notch without filling the notch", async () => {
        // An L of 300 mm²: a square of 20 mm without its top right quarter.
        const corners = [[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20]];
        const points = corners.map(([x, y]) => `v ${x} ${y} 0`).join("\n");
        const model = await convert("part.obj", `${points}\nf 4 5 6 1 2 3`);
        expect(model.points).toHaveLength(12);
        expect(area(model.points)).toBe(300);
        expect(model.normals.every((normal: number[]) => normal[2] === 1)).toBe(true);
    });

    it("reads text and binary PLY, whatever else its points have", async () => {
        const header = (format: string) => `ply\nformat ${format} 1.0\ncomment made by hand\nelement vertex 3\nproperty float x\nproperty float y\n`
            + "property float z\nproperty uchar red\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n";
        const text = TRIANGLE.map((point) => `${point.join(" ")} 255`).join("\n");
        expect((await convert("part.ply", `${header("ascii")}${text}\n3 0 1 2\n`)).points).toEqual(TRIANGLE);

        for (const [format, little] of [["binary_little_endian", true], ["binary_big_endian", false]] as const) {
            const body = new DataView(new ArrayBuffer(3 * 13 + 13));
            TRIANGLE.forEach((point, row) => point.forEach((value, axis) => body.setFloat32(row * 13 + axis * 4, value, little)));
            body.setUint8(39, 3);
            [0, 1, 2].forEach((point) => body.setInt32(40 + point * 4, point, little));
            const file = Buffer.concat([new TextEncoder().encode(header(format)), new Uint8Array(body.buffer)]);
            expect((await convert("part.ply", new Uint8Array(file))).points).toEqual(TRIANGLE);
            await expect(convert("part.ply", new Uint8Array(file.subarray(0, -4)))).rejects.toThrow("may not be complete");
        }
    });

    it("reads a WRL at KiCad's size, with its colours, places and shapes used twice", async () => {
        const wrl = `#VRML V2.0 utf8
            # exported by hand
            DEF part Transform { translation 1 0 0 rotation 0 0 1 1.5707963 scale 2 1 1 children [
                Shape {
                    appearance Appearance { material DEF red Material { diffuseColor 1 0 0 transparency 0.0 } }
                    geometry DEF face IndexedFaceSet { convex FALSE
                        coord Coordinate { point [0 0 0, 1 0 0, 0 1 0] } coordIndex [0,1,2,-1] }
                }
            ] }
            Shape { appearance Appearance { material Material { diffuseColor 0 0 1 } } geometry USE face }`;
        const model = await convert("part.wrl", wrl);
        expect(model.colors).toEqual([[1, 0, 0], [0, 0, 1]]);
        // Stretched, then turned by 90 degrees, then moved. A unit is 2.54 mm.
        expect(model.points.slice(0, 3)).toEqual([[2.54, 0, 0], [2.54, 5.08, 0], [0, 0, 0]]);
        expect(model.points.slice(3)).toEqual([[0, 0, 0], [2.54, 0, 0], [0, 2.54, 0]]);
        expect(await convert("part.wrz", new Uint8Array(gzipSync(wrl)))).toEqual(model);
        await expect(convert("part.wrl", "#VRML V1.0 ascii\nSeparator {}")).rejects.toThrow("VRML 1.0");
        await expect(convert("part.wrl", wrl.slice(0, 300))).rejects.toThrow("not complete");
    });

    it("shows each side of a WRL face written twice in its own colour", async () => {
        const face = (color: string, order: string) => `Shape { appearance Appearance { material Material { diffuseColor ${color} } }`
            + ` geometry IndexedFaceSet { coord Coordinate { point [0 0 0, 1 0 0, 0 1 0] } coordIndex [${order}] } }`;
        const model = await convert("part.wrl", `#VRML V2.0 utf8\n${face("0 1 0", "0 1 2")} ${face("0.6 0.7 0.7", "2 1 0")}`);
        expect(model.colors).toEqual([[0, 1, 0], [0.6, 0.7, 0.7]]);
        // The green side looks up. The other looks down, and is below it.
        expect(model.normals.map((normal: number[]) => normal[2])).toEqual([1, 1, 1, -1, -1, -1]);
        expect(model.points.map((point: number[]) => point[2])).toEqual([0, 0, 0, -0.01, -0.01, -0.01]);
    });

    it("cuts out a hole drawn as a cut to it and back", async () => {
        // A square of 30 mm with a hole of 10 mm: 800 mm².
        const ring = [[0, 0], [30, 0], [30, 30], [0, 30], [0, 0], [10, 10], [10, 20], [20, 20], [20, 10], [10, 10]];
        const points = ring.map(([x, y]) => `v ${x} ${y} 0`).join("\n");
        const model = await convert("part.obj", `${points}\nf 1 2 3 4 5 6 7 8 9 10`);
        expect(area(model.points)).toBe(800);
        const triangles = Array.from({ length: model.points.length / 3 }, (_, index) => area(model.points.slice(index * 3, index * 3 + 3)));
        expect(triangles.every((size) => size >= 0)).toBe(true);
    });

    it("reads a 3MF with its unit, colours and an object kept in another file", async () => {
        const mesh = `<mesh><vertices>${TRIANGLE.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join("")}</vertices>`
            + '<triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh>';
        const model = (unit: string, body: string) => `<?xml version="1.0"?><model unit="${unit}" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"`
            + ` xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">${body}</model>`;
        const file = zip({
            "_rels/.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                + '<Relationship Target="/3D/main.model" Id="r1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
            "3D/main.model": model("millimeter", '<resources><object id="2"><components><component p:path="/3D/Objects/part.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 5 0 0"/></components></object></resources>'
                + '<build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 3"/></build>'),
            "3D/Objects/part.model": model("millimeter", `<resources><basematerials id="9"><base name="PLA" displaycolor="#00FF00FF"/></basematerials><object id="1" pid="9" pindex="0">${mesh}</object></resources>`),
        });
        const read = await convert("part.3mf", file);
        expect(read.points).toEqual([[5, 0, 3], [15, 0, 3], [5, 20, 3]]);
        expect(read.colors).toEqual([[0, 1, 0]]);

        // As the 3MF library writes it.
        const inches = zip({ "3D/3dmodel.model": model("inch", `<resources><object id="1">${mesh}</object></resources><build><item objectid="1"/></build>`) }, true);
        expect((await convert("part.3mf", inches)).points[1]).toEqual([254, 0, 0]);
    });

    it("refuses files that are not what their name says, and empty models", async () => {
        for (const name of ["a.stl", "a.ply", "a.wrl", "a.3mf"]) await expect(convert(name, "hello")).rejects.toThrow(/^This is not/);
        await expect(convert("a.obj", "v 0 0 0")).rejects.toThrow("no surfaces");
    });
});
