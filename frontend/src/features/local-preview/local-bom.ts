import { buildFileLines, guessMapping } from "@/features/supply/bom-file-model";
import type { EcadSource } from "@/lib/ecad-viewer";
import { folderOf, joinPath } from "@/lib/schematic-file";

/** An expression of a KiCad file: `(name value (name value) ...)`. */
type Node = (string | Node)[];

const TOKEN = /[()]|"([^"\\]*(?:\\.[^"\\]*)*)"|[^\s()"]+/g;

/** Reads a KiCad file. A quoted value and a bare one come out the same. */
function parse(text: string): Node {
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

const children = (node: Node, name: string) => node.filter((child): child is Node => Array.isArray(child) && child[0] === name);
function valueOf(node: Node, name: string): string {
    const value = children(node, name)[0]?.[1];
    return typeof value === "string" ? value : "";
}

function fieldsOf(node: Node): Map<string, string> {
    return new Map(children(node, "property").map((field) => [String(field[1]), String(field[2] ?? "")]));
}

const isLeftOut = (node: Node) => valueOf(node, "in_bom") === "no" || valueOf(node, "dnp") === "yes";

/** The references written in the `path` entries of a node, by path. */
function referencesIn(nodes: readonly Node[]): Map<string, string> {
    return new Map(nodes.flatMap((node) => children(node, "path").map((use) => [String(use[1]), valueOf(use, "reference")] as const)));
}

/** The reference a symbol has in one use of its sheet, by the path of that use. */
const referencesOf = (symbol: Node) =>
    referencesIn(children(symbol, "instances").flatMap((instances) => children(instances, "project")));

export interface LocalPart {
    reference: string;
    fields: Map<string, string>;
}

/** The parts to buy: every use of every sheet, a part with several units once, without the ones left out of the BOM or not fitted. */
export function partsIn(sources: readonly EcadSource[]): LocalPart[] {
    const [first] = sources;
    const files = new Map(sources.map((source) => [source.filename, source.content]));
    const read = new Map<string, Node>();
    const sheetAt = (filename: string) => {
        const known = read.get(filename);
        if (known) return known;
        const sheet = parse(files.get(filename) ?? "");
        read.set(filename, sheet);
        return sheet;
    };
    const root = sheetAt(first.filename);
    // KiCad 6 keeps every reference in the first sheet, and its paths start below it.
    const kicad6 = referencesIn(children(root, "symbol_instances"));
    const parts = new Map<string, LocalPart>();

    const visit = (filename: string, path: string, below: string, above: readonly string[]) => {
        // A sheet inside itself has no end.
        if (above.includes(filename)) return;
        const sheet = sheetAt(filename);
        for (const symbol of children(sheet, "symbol")) {
            if (isLeftOut(symbol)) continue;
            const fields = fieldsOf(symbol);
            const uuid = valueOf(symbol, "uuid");
            const reference = referencesOf(symbol).get(path) || kicad6.get(`${below}/${uuid}`) || fields.get("Reference") || "";
            // Power symbols and flags.
            if (reference.startsWith("#")) continue;
            // Parts without a number yet are all "R?", and still are different parts.
            const key = reference && !reference.endsWith("?") ? reference : `${path}/${uuid}`;
            if (!parts.has(key)) parts.set(key, { reference, fields });
        }
        for (const child of children(sheet, "sheet")) {
            if (isLeftOut(child)) continue;
            const uuid = valueOf(child, "uuid");
            const fields = fieldsOf(child);
            const named = fields.get("Sheetfile") ?? fields.get("Sheet file") ?? "";
            visit(joinPath(folderOf(filename), named), `${path}/${uuid}`, `${below}/${uuid}`, [...above, filename]);
        }
    };
    visit(first.filename, `/${valueOf(root, "uuid")}`, "", []);
    return [...parts.values()];
}

const ROLES = { manufacturer: 0, mpn: 1, lcsc: 2, quantity: null, references: null } as const;

/** One line for each different part, with the numbers its symbols carry. `skipped` counts the parts without one. */
export function bomOf(sources: readonly EcadSource[]) {
    const rows = partsIn(sources).map(({ fields }) => {
        const names = [...fields.keys()];
        const values = [...fields.values()];
        // Symbols can name their fields differently, so each one is read by itself.
        const { manufacturer, mpn, lcsc } = guessMapping(names);
        return [manufacturer, mpn, lcsc].map((at) => (at === null ? "" : values[at].replace(/^~$/, "")));
    });
    return buildFileLines(rows, ROLES);
}
