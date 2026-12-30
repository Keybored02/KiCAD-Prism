/** A small file can unpack into one that fills the memory. */
const MAX_UNPACKED_BYTES = 256 * 1024 * 1024;
/** Text files pack up to about 30 times. Far beyond that, a file is made to fill the memory. */
const MAX_RATIO = 200;
/** Small files can pack much better than large ones, and do no harm. */
const RATIO_FROM_BYTES = 8 * 1024 * 1024;
/** What the files of one ZIP may unpack to together, however many are read at once. */
const MAX_ZIP_BYTES = 1024 * 1024 * 1024;

async function unpack(bytes: Uint8Array<ArrayBuffer>, format: CompressionFormat, budget = { left: MAX_UNPACKED_BYTES }): Promise<Uint8Array<ArrayBuffer>> {
    const reader = new Response(bytes).body!.pipeThrough(new DecompressionStream(format)).getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
        chunks.push(next.value);
        size += next.value.length;
        budget.left -= next.value.length;
        if (budget.left < 0 || size > MAX_UNPACKED_BYTES || (size > RATIO_FROM_BYTES && size > bytes.length * MAX_RATIO)) {
            // react-doctor-disable-next-line async-await-in-loop - the loop ends here
            await reader.cancel();
            throw new Error("This file is too large to open here.");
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

export interface ZipEntry {
    /** As the ZIP writes it: a label, never a place to write to. */
    name: string;
    /** What the ZIP says the file unpacks to. It is not checked. */
    size: number;
    read: () => Promise<Uint8Array<ArrayBuffer>>;
}

/** The files in a ZIP, folders left out. */
export function listZip(bytes: Uint8Array<ArrayBuffer>, mostFiles = Infinity): ZipEntry[] {
    try {
        return readList(bytes, mostFiles);
    } catch (cause) {
        // A list that points outside the file.
        if (cause instanceof RangeError) throw new Error("This is not a ZIP file, or it is not complete.");
        throw cause;
    }
}

function readList(bytes: Uint8Array<ArrayBuffer>, mostFiles: number): ZipEntry[] {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // The list of files is found from the end, after which there can be a comment.
    let end = bytes.length - END_BYTES;
    while (end >= 0 && view.getUint32(end, true) !== END) end -= 1;
    if (end < 0) throw new Error("This is not a ZIP file, or it is not complete.");
    const entries: ZipEntry[] = [];
    const budget = { left: MAX_ZIP_BYTES };
    const unpacked = new Map<ZipEntry, number>();
    const unpackEntry = async (entry: ZipEntry, method: number, size: number, place: number) => {
        const start = place + 30 + view.getUint16(place + 26, true) + view.getUint16(place + 28, true);
        const packed = bytes.subarray(start, start + size);
        if (method === 0) return packed;
        if (method !== 8) throw new Error("This file is packed in a way Prism cannot read.");
        // A file read again takes the place of its first copy.
        budget.left += unpacked.get(entry) ?? 0;
        unpacked.delete(entry);
        const content = await unpack(packed, "deflate-raw", budget);
        unpacked.set(entry, content.length);
        return content;
    };
    let at = view.getUint32(end + 16, true);
    if (at === ELSEWHERE) at = readLong(view, readLong(view, end - 12) + 48);
    if (view.getUint16(end + 10, true) > 0 && view.getUint32(at, true) !== ENTRY) {
        throw new Error("This is not a ZIP file, or it is not complete.");
    }
    // The list ends where another kind of record begins.
    while (view.getUint32(at, true) === ENTRY) {
        const nameLength = view.getUint16(at + 28, true);
        const extra = at + 46 + nameLength;
        const next = extra + view.getUint16(at + 30, true);
        const [length, size, place] = longFields(view, extra, next, [24, 20, 42].map((field) => view.getUint32(at + field, true)));
        const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
        const encrypted = (view.getUint16(at + 8, true) & 1) === 1;
        const method = encrypted ? -1 : view.getUint16(at + 10, true);
        if (!name.endsWith("/")) {
            if (entries.length === mostFiles) throw new Error(`This ZIP has more than ${mostFiles.toLocaleString()} files.`);
            const entry: ZipEntry = { name, size: length, read: () => unpackEntry(entry, method, size, place) };
            entries.push(entry);
        }
        at = next + view.getUint16(at + 32, true);
    }
    return entries;
}

/** Reads files out of a ZIP by their name. */
export function openZip(bytes: Uint8Array<ArrayBuffer>): (name: string) => Promise<Uint8Array<ArrayBuffer> | null> {
    const entries = new Map(listZip(bytes).map((entry) => [entry.name.toLowerCase(), entry]));
    return async (name) => await entries.get(name.replace(/^\/+/, "").toLowerCase())?.read() ?? null;
}
