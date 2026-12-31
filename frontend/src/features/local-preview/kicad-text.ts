/** An expression of a KiCad file: `(name value (name value) ...)`. */
export type Node = (string | Node)[];

const TOKEN = /[()]|"([^"\\]*(?:\\.[^"\\]*)*)"|[^\s()"]+/g;

/** Reads a KiCad file. A quoted value and a bare one come out the same. */
export function parse(text: string): Node {
    const top: Node = [];
    const open = [top];
    for (const match of text.matchAll(TOKEN)) {
        const token = match[0];
        if (token === "(") {
            const node: Node = [];
            open[open.length - 1].push(node);
            open.push(node);
        } else if (token === ")") {
            if (open.length > 1) open.pop();
        } else open[open.length - 1].push(match[1]?.replace(/\\(.)/g, "$1") ?? token);
    }
    return (top[0] as Node | undefined) ?? [];
}

/** The text of every form with this name at a depth, the file itself being 1. */
export function* formsAt(text: string, head: string, depth: number): Generator<string> {
    let level = 0;
    let start = -1;
    for (const match of text.matchAll(TOKEN)) {
        if (match[0] === "(") {
            level += 1;
            if (level === depth && text.startsWith(head, match.index + 1)) start = match.index;
        } else if (match[0] === ")") {
            if (level === depth && start >= 0) {
                yield text.slice(start, match.index + 1);
                start = -1;
            }
            level -= 1;
        }
    }
}

export const children = (node: Node, name: string) => node.filter((child): child is Node => Array.isArray(child) && child[0] === name);
export function valueOf(node: Node, name: string): string {
    const value = children(node, name)[0]?.[1];
    return typeof value === "string" ? value : "";
}

export function fieldsOf(node: Node): Map<string, string> {
    return new Map(children(node, "property").map((field) => [String(field[1]), String(field[2] ?? "")]));
}
