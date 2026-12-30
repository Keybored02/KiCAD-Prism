/** A small file can unpack into one that fills the memory. */
const MAX_UNPACKED_BYTES = 256 * 1024 * 1024;

async function unpack(bytes: Uint8Array<ArrayBuffer>, format: CompressionFormat): Promise<Uint8Array<ArrayBuffer>> {
    const reader = new Response(bytes).body!.pipeThrough(new DecompressionStream(format)).getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
        chunks.push(next.value);
        size += next.value.length;
        if (size > MAX_UNPACKED_BYTES) {
            // react-doctor-disable-next-line async-await-in-loop - the loop ends here
            await reader.cancel();
            throw new Error("This model is too large to show. Download it to open it.");
        }
    }
    const all = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
        all.set(chunk, at);
        at += chunk.length;
    }
    return all;
}

/** The bytes of a gzip file, or the same bytes when they are not packed. */
export async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
    return bytes[0] === 0x1f && bytes[1] === 0x8b ? unpack(bytes, "gzip") : bytes;
}

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const END_BYTES = 22;
/** In the 64-bit form, which the 3MF library always writes, a number that is kept somewhere else reads as this. */
const ELSEWHERE = 0xffffffff;

const readLong = (view: DataView, at: number) => Number(view.getBigUint64(at, true));

/** The packed size and the place of a file whose list entry has them in its extra fields. */
function longFields(view: DataView, extra: number, end: number, fields: number[]): number[] {
    for (let at = extra; at + 4 <= end; at += 4 + view.getUint16(at + 2, true)) {
        if (view.getUint16(at, true) !== 1) continue;
        let next = at + 4;
        return fields.map((field) => {
            if (field !== ELSEWHERE) return field;
            next += 8;
            return readLong(view, next - 8);
        });
    }
    return fields;
}

/** Reads files out of a ZIP by their name. */
export function openZip(bytes: Uint8Array<ArrayBuffer>): (name: string) => Promise<Uint8Array<ArrayBuffer> | null> {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // The list of files is found from the end, after which there can be a comment.
    let end = bytes.length - END_BYTES;
    while (end >= 0 && view.getUint32(end, true) !== END) end -= 1;
    if (end < 0) throw new Error("This is not a ZIP file, or it is not complete.");
    const entries = new Map<string, { method: number; size: number; at: number }>();
    let at = view.getUint32(end + 16, true);
    if (at === ELSEWHERE) at = readLong(view, readLong(view, end - 12) + 48);
    // The list ends where another kind of record begins.
    while (view.getUint32(at, true) === ENTRY) {
        const nameLength = view.getUint16(at + 28, true);
        const extra = at + 46 + nameLength;
        const next = extra + view.getUint16(at + 30, true);
        const [, size, place] = longFields(view, extra, next, [24, 20, 42].map((field) => view.getUint32(at + field, true)));
        const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
        entries.set(name.toLowerCase(), { method: view.getUint16(at + 10, true), size, at: place });
        at = next + view.getUint16(at + 32, true);
    }
    return async (name) => {
        const entry = entries.get(name.replace(/^\/+/, "").toLowerCase());
        if (!entry) return null;
        const start = entry.at + 30 + view.getUint16(entry.at + 26, true) + view.getUint16(entry.at + 28, true);
        const packed = bytes.subarray(start, start + entry.size);
        if (entry.method === 0) return packed;
        if (entry.method !== 8) throw new Error("This file is packed in a way Prism cannot read.");
        return unpack(packed, "deflate-raw");
    };
}
