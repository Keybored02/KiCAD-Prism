/**
 * The text of a file whose encoding nobody declared, or null when it is not text.
 *
 * Model files come from many tools: LTspice writes UTF-16, with or without a
 * byte order mark, and older vendor files use Windows-1252.
 */
export function decodeText(bytes: Uint8Array): string | null {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
    const head = bytes.subarray(0, 2048);
    if (head.includes(0)) {
        // Latin letters in UTF-16 have a zero as every second byte.
        const zeros = head.filter((byte, index) => index % 2 === 1 && byte === 0).length;
        return zeros > head.length / 4 ? new TextDecoder("utf-16le").decode(bytes) : null;
    }
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder("windows-1252").decode(bytes);
    }
}
