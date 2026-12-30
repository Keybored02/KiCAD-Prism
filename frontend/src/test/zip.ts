import { deflateRawSync } from "node:zlib";

/** A ZIP with its files packed, as other programs write it; `long` in the 64-bit form, as 3MF writers do. */
export function zip(files: Record<string, string>, long = false) {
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
        entry.setUint32(24, content.length, true);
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
