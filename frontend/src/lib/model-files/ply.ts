import { addPolygon } from "./polygon";
import { TriangleMesh, type Point } from "./triangle-mesh";

type Read = (type: string) => number;
interface Property { name: string; type: string; countType?: string }
interface Element { name: string; count: number; properties: Property[] }

const SIZES: Record<string, number> = {
    char: 1, int8: 1, uchar: 1, uint8: 1, short: 2, int16: 2, ushort: 2, uint16: 2,
    int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8,
};

function readHeader(text: string): { format: string; elements: Element[] } {
    let format = "";
    const elements: Element[] = [];
    for (const line of text.split(/\r?\n/)) {
        const words = line.trim().split(/\s+/);
        if (words[0] === "format") format = words[1];
        if (words[0] === "element") elements.push({ name: words[1], count: Number(words[2]), properties: [] });
        if (words[0] === "property") {
            elements.at(-1)?.properties.push(words[1] === "list"
                ? { countType: words[2], type: words[3], name: words[4] }
                : { type: words[1], name: words[2] });
        }
    }
    return { format, elements };
}

function binaryReader(view: DataView, littleEndian: boolean): Read {
    let at = 0;
    return (type) => {
        const start = at;
        at += SIZES[type] ?? Number.NaN;
        switch (type) {
            case "char": case "int8": return view.getInt8(start);
            case "uchar": case "uint8": return view.getUint8(start);
            case "short": case "int16": return view.getInt16(start, littleEndian);
            case "ushort": case "uint16": return view.getUint16(start, littleEndian);
            case "int": case "int32": return view.getInt32(start, littleEndian);
            case "uint": case "uint32": return view.getUint32(start, littleEndian);
            case "float": case "float32": return view.getFloat32(start, littleEndian);
            case "double": case "float64": return view.getFloat64(start, littleEndian);
            default: throw new Error(`This PLY file has a value of an unknown type: ${type}`);
        }
    };
}

function textReader(text: string): Read {
    const values = text.matchAll(/\S+/g);
    return () => Number(values.next().value?.[0]);
}

/** A PLY file, text or binary, read as millimetres: the format does not say its unit. */
export function readPly(bytes: Uint8Array): TriangleMesh {
    const start = new TextDecoder("latin1").decode(bytes.subarray(0, 65_536));
    const end = /end_header\r?\n/.exec(start);
    if (!start.startsWith("ply") || !end) throw new Error("This is not a PLY file.");
    const { format, elements } = readHeader(start.slice(0, end.index));
    const body = bytes.subarray(end.index + end[0].length);
    const read = format === "ascii"
        ? textReader(new TextDecoder().decode(body))
        : binaryReader(new DataView(body.buffer, body.byteOffset, body.byteLength), format === "binary_little_endian");
    const points: Point[] = [];
    const mesh = new TriangleMesh();
    for (const element of elements) {
        for (let index = 0; index < element.count; index += 1) {
            const values: Record<string, number> = {};
            let face: number[] = [];
            for (const { name, type, countType } of element.properties) {
                if (!countType) {
                    values[name] = read(type);
                    continue;
                }
                const count = read(countType);
                if (!(count <= bytes.length)) throw new Error("This PLY file is not complete.");
                const list = Array.from({ length: count }, () => read(type));
                if (/^vertex_ind(ex|ices)$/.test(name)) face = list;
            }
            if (element.name === "vertex") points.push([values.x, values.y, values.z]);
            else if (element.name === "face") {
                addPolygon(mesh, face.map((point) => {
                    if (!points[point]) throw new Error("This PLY file names a point it does not have.");
                    return points[point];
                }));
            }
        }
    }
    return mesh;
}
