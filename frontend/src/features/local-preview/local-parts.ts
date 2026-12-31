import type { EcadSource } from "@/lib/ecad-viewer";
import { folderOf, joinPath } from "@/lib/schematic-file";
import { children, fieldsOf, parse, valueOf, type Node } from "./kicad-text";

export interface LocalPart {
    reference: string;
    fields: Map<string, string>;
    /** Marked as not fitted, or on a sheet that is. */
    dnp: boolean;
    inBom: boolean;
    /** Where its symbol is. A board has none. */
    symbol?: { filename: string; libId: string; name: string };
}

/** What a sheet hands down to the parts on it. */
type Flags = Pick<LocalPart, "dnp" | "inBom">;

const flagsOf = (node: Node, above: Flags): Flags => ({
    dnp: above.dnp || valueOf(node, "dnp") === "yes",
    inBom: above.inBom && valueOf(node, "in_bom") !== "no",
});

/** The references written in the `path` entries of a node, by path. */
function referencesIn(nodes: readonly Node[]): Map<string, string> {
    return new Map(nodes.flatMap((node) => children(node, "path").map((use) => [String(use[1]), valueOf(use, "reference")] as const)));
}

/** The reference a symbol has in one use of its sheet, by the path of that use. */
const referencesOf = (symbol: Node) =>
    referencesIn(children(symbol, "instances").flatMap((instances) => children(instances, "project")));

/** Every part of a schematic: each use of each sheet, a part with several units once. */
export function schematicParts(sources: readonly EcadSource[]): LocalPart[] {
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

    const visit = (filename: string, path: string, below: string, above: readonly string[], flags: Flags) => {
        // A sheet inside itself has no end.
        if (above.includes(filename)) return;
        const sheet = sheetAt(filename);
        for (const symbol of children(sheet, "symbol")) {
            const fields = fieldsOf(symbol);
            const uuid = valueOf(symbol, "uuid");
            const reference = referencesOf(symbol).get(path) || kicad6.get(`${below}/${uuid}`) || fields.get("Reference") || "";
            // Power symbols and flags.
            if (reference.startsWith("#")) continue;
            // Parts without a number yet are all "R?", and still are different parts.
            const key = reference && !reference.endsWith("?") ? reference : `${path}/${uuid}`;
            if (!parts.has(key)) {
                const libId = valueOf(symbol, "lib_id");
                // A symbol edited in the schematic has a name of its own there.
                const name = valueOf(symbol, "lib_name") || libId;
                parts.set(key, { reference, fields, ...flagsOf(symbol, flags), symbol: { filename, libId, name } });
            }
        }
        for (const child of children(sheet, "sheet")) {
            const uuid = valueOf(child, "uuid");
            const fields = fieldsOf(child);
            const named = fields.get("Sheetfile") ?? fields.get("Sheet file") ?? "";
            visit(joinPath(folderOf(filename), named), `${path}/${uuid}`, `${below}/${uuid}`, [...above, filename], flagsOf(child, flags));
        }
    };
    visit(first.filename, `/${valueOf(root, "uuid")}`, "", [], { dnp: false, inBom: true });
    return [...parts.values()];
}

export function footprintFields(footprint: Node): Map<string, string> {
    const fields = fieldsOf(footprint);
    // KiCad 7 and earlier write the reference and the value as texts.
    for (const [, kind, text] of children(footprint, "fp_text")) {
        const name = kind === "reference" ? "Reference" : kind === "value" ? "Value" : null;
        if (name && !fields.has(name)) fields.set(name, String(text));
    }
    return fields;
}

/** The parts of a board, for one that has no schematic. */
export function boardParts(sources: readonly EcadSource[]): LocalPart[] {
    return children(parse(sources[0].content), "footprint").map((footprint) => {
        const attributes = children(footprint, "attr")[0] ?? [];
        const fields = footprintFields(footprint);
        fields.set("Footprint", String(footprint[1]));
        return {
            reference: fields.get("Reference") ?? "",
            fields,
            dnp: attributes.includes("dnp"),
            inBom: !attributes.includes("exclude_from_bom"),
        };
    });
}
