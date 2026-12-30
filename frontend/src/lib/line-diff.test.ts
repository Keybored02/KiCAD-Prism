import { expect, it } from "vitest";

import { changedParts, diffLines, linesOf } from "./line-diff";

const SIGN = { same: " ", removed: "-", added: "+" };
const signed = (before: string, after: string) => diffLines(before, after).map((line) => `${SIGN[line.kind]}${line.text}`);

it("lists the lines that went, came and stayed", () => {
    expect(signed("a\nb\nc\n", "a\nx\nc\nd\n")).toEqual([" a", "-b", "+x", " c", "+d"]);
    expect(diffLines("a\nb\n", "b\n")).toEqual([
        { kind: "removed", text: "a", before: 1, other: undefined },
        { kind: "same", text: "b", before: 2, after: 1 },
    ]);
    expect(signed("", "a\n")).toEqual(["+a"]);
    expect(signed("a\n", "")).toEqual(["-a"]);
    expect(signed("", "")).toEqual([]);
});

it("ignores the kind of line end, and one at the end of the text", () => {
    expect(signed("a\r\nb\r\n", "a\nb")).toEqual([" a", " b"]);
    expect(signed("a\n\n", "a\n")).toEqual([" a", "-"]);
});

it("gives back both texts, whatever changed", () => {
    // A small generator with a fixed start, so a failure can be repeated.
    let seed = 7;
    const next = (limit: number) => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return Math.floor((seed / 2147483648) * limit);
    };
    for (let round = 0; round < 400; round += 1) {
        const text = () => Array.from({ length: next(14) }, () => "abcdef"[next(6)]).join("\n");
        const [before, after] = [text(), text()];
        const lines = diffLines(before, after);
        expect(lines.filter((line) => line.kind !== "added").map((line) => line.text)).toEqual(linesOf(before));
        expect(lines.filter((line) => line.kind !== "removed").map((line) => line.text)).toEqual(linesOf(after));
        expect(lines.flatMap((line) => line.before ?? [])).toEqual(linesOf(before).map((_line, index) => index + 1));
        expect(lines.flatMap((line) => line.after ?? [])).toEqual(linesOf(after).map((_line, index) => index + 1));
    }
});

it("keeps a long text lined up when many of its lines changed", () => {
    const rows = Array.from({ length: 20_000 }, (_, index) => `R${index},10k`);
    const changed = rows.map((row, index) => (index % 4 === 0 ? `${row},DNP` : row));
    const lines = diffLines(rows.join("\n"), changed.join("\n"));
    expect(lines.filter((line) => line.kind === "same")).toHaveLength(15_000);
    // Nothing in common, and no line to hold on to.
    expect(diffLines("a\nb\n".repeat(5_000), "c\nd\n".repeat(5_000))).toHaveLength(20_000);
});

it("marks the words that changed in a line", () => {
    expect(changedParts("R1,10k,0402", "R1,22k,0402")).toEqual([
        { text: "R1,", changed: false }, { text: "10k", changed: true }, { text: ",0402", changed: false },
    ]);
    expect(changedParts("Power supply", "Three test points")).toEqual([{ text: "Power supply", changed: false }]);
});
