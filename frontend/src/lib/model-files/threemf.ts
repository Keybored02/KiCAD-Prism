import { openZip } from "@/lib/archive";
import { TriangleMesh, type Point } from "./triangle-mesh";

type Color = Parameters<TriangleMesh["add"]>[3];
type Place = (point: Point) => Point;

const MILLIMETRES: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const MODEL_RELATION = "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel";
/** An object made of itself would never end. */
const MAX_DEPTH = 32;

interface Part {
    scale: number;
    root: Element;
    objects: Map<string, Element>;
    /** The colours of each group of materials, by its id. */
    colors: Map<string, Color[]>;
}

const all = (parent: Element | Document, name: string) => Array.from(parent.getElementsByTagNameNS("*", name));

function readColor(value: string | null): Color {
    const parts = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(value ?? "");
    return parts ? [parseInt(parts[1], 16) / 255, parseInt(parts[2], 16) / 255, parseInt(parts[3], 16) / 255] : undefined;
}

/** `transform`: a 4 by 3 matrix, the last row being the offset. */
function placeOf(element: Element, inside: Place): Place {
    const m = (element.getAttribute("transform") ?? "").trim().split(/\s+/).map(Number);
    if (m.length !== 12) return inside;
    return ([x, y, z]) => inside([
        x * m[0] + y * m[3] + z * m[6] + m[9],
        x * m[1] + y * m[4] + z * m[7] + m[10],
        x * m[2] + y * m[5] + z * m[8] + m[11],
    ]);
}

function readPart(bytes: Uint8Array): Part {
    const document = new DOMParser().parseFromString(new TextDecoder().decode(bytes), "application/xml");
    const root = document.documentElement;
    if (root.localName !== "model") throw new Error("This 3MF file has a model that cannot be read.");
    const colors = new Map<string, Color[]>();
    for (const [group, item, value] of [["basematerials", "base", "displaycolor"], ["colorgroup", "color", "color"]]) {
        for (const element of all(root, group)) {
            colors.set(element.getAttribute("id") ?? "", all(element, item).map((entry) => readColor(entry.getAttribute(value))));
        }
    }
    return {
        root, colors, scale: MILLIMETRES[root.getAttribute("unit") ?? "millimeter"] ?? 1,
        objects: new Map(all(root, "object").map((element) => [element.getAttribute("id") ?? "", element])),
    };
}

function addTriangles(mesh: TriangleMesh, part: Part, object: Element, place: Place) {
    const number = (element: Element, name: string) => Number.parseFloat(element.getAttribute(name) ?? "");
    const points = all(object, "vertex").map((vertex) => {
        const [x, y, z] = place([number(vertex, "x"), number(vertex, "y"), number(vertex, "z")]);
        return [x * part.scale, y * part.scale, z * part.scale] as const;
    });
    for (const triangle of all(object, "triangle")) {
        const corners = ["v1", "v2", "v3"].map((name) => points[number(triangle, name)]);
        if (corners.includes(undefined as never)) throw new Error("This 3MF file names a point it does not have.");
        const group = triangle.getAttribute("pid") ?? object.getAttribute("pid") ?? "";
        const index = triangle.getAttribute("p1") ?? object.getAttribute("pindex") ?? "0";
        mesh.add(corners[0], corners[1], corners[2], part.colors.get(group)?.[Number(index)]);
    }
}

/** A 3MF file. Its objects can be made of others, also from another file of the archive. */
export async function readThreemf(bytes: Uint8Array<ArrayBuffer>): Promise<TriangleMesh> {
    const file = openZip(bytes);
    const parts = new Map<string, Part>();
    const partAt = async (path: string) => {
        const known = parts.get(path);
        if (known) return known;
        const content = await file(path);
        if (!content) throw new Error("This 3MF file has no model in it.");
        const part = readPart(content);
        parts.set(path, part);
        return part;
    };
    const relations = await file("_rels/.rels");
    const links = relations ? all(new DOMParser().parseFromString(new TextDecoder().decode(relations), "application/xml"), "Relationship") : [];
    const start = links.find((link) => link.getAttribute("Type") === MODEL_RELATION)?.getAttribute("Target") ?? "3D/3dmodel.model";
    const mesh = new TriangleMesh();

    const addObject = async (path: string, id: string, place: Place, depth: number): Promise<void> => {
        const part = await partAt(path);
        const object = part.objects.get(id);
        if (!object || depth > MAX_DEPTH) throw new Error("This 3MF file names an object it does not have.");
        addTriangles(mesh, part, object, place);
        // react-doctor-disable-next-line async-await-in-loop - the triangles are added in the order of the file
        for (const component of all(object, "component")) await addReferred(component, path, place, depth + 1);
    };
    const addReferred = (element: Element, path: string, place: Place, depth: number) => {
        // The path is in a namespace of its own, whose prefix is up to the program that wrote the file.
        const other = Array.from(element.attributes).find((attribute) => attribute.localName === "path")?.value;
        return addObject(other ?? path, element.getAttribute("objectid") ?? "", placeOf(element, place), depth);
    };
    // react-doctor-disable-next-line async-await-in-loop - the triangles are added in the order of the file
    for (const item of all((await partAt(start)).root, "item")) await addReferred(item, start, (point) => point, 0);
    return mesh;
}
