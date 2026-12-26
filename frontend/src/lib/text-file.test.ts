import { expect, it } from "vitest";

import { decodeText } from "./text-file";

const utf16 = (text: string) => new Uint8Array(new Uint16Array([...text].map((c) => c.charCodeAt(0))).buffer);

it("reads UTF-8, with or without a byte order mark", () => {
    expect(decodeText(new TextEncoder().encode("R1 1 0 10µ"))).toBe("R1 1 0 10µ");
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x2a]))).toBe("*");
});

it("reads the UTF-16 of LTspice, with or without a byte order mark", () => {
    expect(decodeText(utf16("\ufeff* LTspice\n"))).toBe("* LTspice\n");
    expect(decodeText(utf16("* LTspice 10µ\n"))).toBe("* LTspice 10µ\n");
});

it("reads an old vendor file, where one byte is one letter", () => {
    expect(decodeText(new Uint8Array([0x31, 0x30, 0xb5]))).toBe("10µ");
});

it("says that a binary file is not text", () => {
    expect(decodeText(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 8, 1, 7, 9, 5, 5]))).toBeNull();
    expect(decodeText(new Uint8Array())).toBe("");
});
