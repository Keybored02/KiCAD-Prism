/** Past this many edits in one stretch, the stretch is given as replaced. */
const MAX_EDITS = 1000;

/** Places that are equal in `a` and `b`, in order. */
type Pair = [a: number, b: number];

/** The longest run of pairs whose second places go up. The first ones already do. */
function rising(pairs: Pair[]): Pair[] {
    const ends: number[] = [];
    const before = new Array<number>(pairs.length);
    pairs.forEach(([, place], index) => {
        let low = 0;
        let high = ends.length;
        while (low < high) {
            const middle = (low + high) >> 1;
            if (pairs[ends[middle]][1] < place) low = middle + 1;
            else high = middle;
        }
        before[index] = low > 0 ? ends[low - 1] : -1;
        ends[low] = index;
    });
    const run: Pair[] = [];
    for (let index = ends.at(-1) ?? -1; index >= 0; index = before[index]) run.push(pairs[index]);
    return run.reverse();
}

/** Items that are once in `a` and once in `b`. They keep a long text lined up, and the rest is compared between them. */
function anchors(a: string[], b: string[]): Pair[] {
    const placesOf = (items: string[]) => {
        const places = new Map<string, number>();
        items.forEach((item, place) => places.set(item, places.has(item) ? -1 : place));
        return places;
    };
    const inB = placesOf(b);
    const pairs: Pair[] = [];
    for (const [item, place] of placesOf(a)) {
        const other = inB.get(item) ?? -1;
        if (place >= 0 && other >= 0) pairs.push([place, other]);
    }
    return rising(pairs.sort((left, right) => left[0] - right[0]));
}

/** The shortest edit from `a` to `b`, by Myers' algorithm. Null past `MAX_EDITS`. */
function shortestEdit(a: string[], b: string[]): Pair[] | null {
    const limit = Math.min(a.length + b.length, MAX_EDITS);
    const reach = new Int32Array(2 * limit + 3);
    const middle = limit + 1;
    const steps: Int32Array[] = [];
    for (let edits = 0; edits <= limit; edits += 1) {
        steps.push(reach.slice(middle - edits - 1, middle + edits + 2));
        for (let line = -edits; line <= edits; line += 2) {
            const down = line === -edits || (line !== edits && reach[middle + line - 1] < reach[middle + line + 1]);
            let x = down ? reach[middle + line + 1] : reach[middle + line - 1] + 1;
            while (x < a.length && x - line < b.length && a[x] === b[x - line]) x += 1;
            reach[middle + line] = x;
            if (x >= a.length && x - line >= b.length) return walkBack(steps, a.length, b.length);
        }
    }
    return null;
}

function walkBack(steps: Int32Array[], endA: number, endB: number): Pair[] {
    const pairs: Pair[] = [];
    let x = endA;
    let y = endB;
    for (let edits = steps.length - 1; edits >= 0; edits -= 1) {
        const reached = (line: number) => steps[edits][line + edits + 1];
        const line = x - y;
        const down = line === -edits || (line !== edits && reached(line - 1) < reached(line + 1));
        const fromLine = down ? line + 1 : line - 1;
        const fromX = edits === 0 ? 0 : reached(fromLine);
        const fromY = edits === 0 ? 0 : fromX - fromLine;
        while (x > fromX && y > fromY) {
            x -= 1;
            y -= 1;
            pairs.push([x, y]);
        }
        x = fromX;
        y = fromY;
    }
    return pairs.reverse();
}

/** Which items of `a` and `b` stayed, in order. */
export function samePairs(a: string[], b: string[]): Pair[] {
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
        endA -= 1;
        endB -= 1;
    }
    const pairs: Pair[] = Array.from({ length: start }, (_, index) => [index, index]);
    const restA = a.slice(start, endA);
    const restB = b.slice(start, endB);
    let [fromA, fromB] = [0, 0];
    for (const [toA, toB] of [...anchors(restA, restB), [restA.length, restB.length] as Pair]) {
        const between = shortestEdit(restA.slice(fromA, toA), restB.slice(fromB, toB)) ?? [];
        for (const [x, y] of between) pairs.push([start + fromA + x, start + fromB + y]);
        if (toA < restA.length) pairs.push([start + toA, start + toB]);
        fromA = toA + 1;
        fromB = toB + 1;
    }
    for (let index = 0; endA + index < a.length; index += 1) pairs.push([endA + index, endB + index]);
    return pairs;
}

export interface DiffLine {
    kind: "same" | "removed" | "added";
    text: string;
    /** The number of the line in the first text, and in the second. */
    before?: number;
    after?: number;
    /** The line that took its place, or that it took the place of. */
    other?: string;
}

/** The lines of a text. The end of the last one is not a line, and the kind of line end does not count. */
export function linesOf(text: string): string[] {
    const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
    return lines === "" ? [] : lines.split("\n");
}

/** Every line of the two texts in reading order. Where some were replaced, the old ones come first. */
export function diffLines(before: string, after: string): DiffLine[] {
    const a = linesOf(before);
    const b = linesOf(after);
    const lines: DiffLine[] = [];
    let [x, y] = [0, 0];
    for (const [nextX, nextY] of [...samePairs(a, b), [a.length, b.length] as Pair]) {
        const [fromX, fromY] = [x, y];
        for (; x < nextX; x += 1) {
            const at = fromY + x - fromX;
            lines.push({ kind: "removed", text: a[x], before: x + 1, other: at < nextY ? b[at] : undefined });
        }
        for (; y < nextY; y += 1) {
            const at = fromX + y - fromY;
            lines.push({ kind: "added", text: b[y], after: y + 1, other: at < nextX ? a[at] : undefined });
        }
        if (x < a.length && y < b.length) lines.push({ kind: "same", text: a[x], before: x + 1, after: y + 1 });
        x += 1;
        y += 1;
    }
    return lines;
}

export interface TextPart {
    text: string;
    changed: boolean;
}

const wordsOf = (text: string) => text.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];

/** The parts of `text` that `other` does not have. One plain part when the two have little in common. */
export function changedParts(text: string, other: string): TextPart[] {
    const words = wordsOf(text);
    const pairs = samePairs(words, wordsOf(other));
    const kept = new Set(pairs.map(([place]) => place));
    const length = pairs.reduce((sum, [place]) => sum + words[place].trim().length, 0);
    if (length * 3 < Math.max(text.trim().length, other.trim().length)) return [{ text, changed: false }];
    const parts: TextPart[] = [];
    words.forEach((word, place) => {
        const changed = !kept.has(place);
        const last = parts.at(-1);
        if (last?.changed === changed) last.text += word;
        else parts.push({ text: word, changed });
    });
    return parts;
}
