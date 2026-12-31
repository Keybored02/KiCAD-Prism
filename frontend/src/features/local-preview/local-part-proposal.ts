import { fetchApi, readApiError } from "@/lib/api";
import type { EcadSource } from "@/lib/ecad-viewer";
import { children, formsAt, parse, valueOf } from "./kicad-text";
import { readLocalBoard, textOf, type LocalDesign } from "./local-design";
import type { LocalFile, LocalFiles } from "./local-files";
import { footprintFields, type LocalPart } from "./local-parts";

const versionOf = (text: string) => /\(version\s+(\d{8})\)/.exec(text)?.[1] ?? "";
const nameOf = (path: string) => path.split(/[\\/]/).pop()!.toLowerCase();

interface Footprint {
    text: string;
    /** The board's version, empty for a footprint from a library. */
    version: string;
}

/** The footprint from its library if that is among the files, else as it is on the board. */
async function footprintOf(opened: LocalFiles, design: LocalDesign, part: LocalPart): Promise<Footprint | null> {
    const [library, name] = (part.fields.get("Footprint") ?? "").split(":");
    if (!name) return null;
    const path = `${library}.pretty/${name}.kicad_mod`.toLowerCase();
    const file = opened.files.find((entry) => `/${entry.path.toLowerCase()}`.endsWith(`/${path}`));
    const text = file && (await textOf(file)).trim();
    // One from before KiCad 6 starts with "module".
    if (text?.startsWith("(footprint")) return { text, version: "" };
    if (!design.board) return null;
    const [board] = await readLocalBoard(opened, design);
    for (const placed of formsAt(board.content, "footprint", 2)) {
        if (footprintFields(parse(placed)).get("Reference") === part.reference) return { text: placed, version: versionOf(board.content) };
    }
    return null;
}

/** The 3D models a footprint names, from the opened files. KiCad's own are not among them. */
function modelsOf(opened: LocalFiles, footprint: Footprint | null): LocalFile[] {
    if (!footprint) return [];
    const named = new Set(children(parse(footprint.text), "model").map(([, path]) => nameOf(String(path))));
    const found = new Map<string, LocalFile>();
    for (const file of opened.files) if (named.has(nameOf(file.path))) found.set(nameOf(file.path), file);
    return [...found.values()];
}

/** Sends one part to Import Center for review: its fields, symbol, footprint and 3D models. Gives the id of the import. */
export async function proposeLocalPart(opened: LocalFiles, design: LocalDesign, sheets: readonly EcadSource[], part: LocalPart): Promise<string> {
    const sheet = sheets.find(({ filename }) => filename === part.symbol?.filename)?.content ?? "";
    const symbol = [...formsAt(sheet, "symbol", 3)].find((form) => valueOf(["", parse(form)], "symbol") === part.symbol?.name);
    if (!part.symbol || !symbol) throw new Error(`The symbol of ${part.reference} is not in the schematic.`);
    const footprint = await footprintOf(opened, design, part);
    const form = new FormData();
    form.append("part", JSON.stringify({
        reference: part.reference,
        value: part.fields.get("Value") ?? "",
        footprint: part.fields.get("Footprint") ?? "",
        fields: Object.fromEntries(part.fields),
        symbol_lib_id: part.symbol.libId,
        symbol,
        symbol_version: versionOf(sheet),
        footprint_text: footprint?.text ?? "",
        footprint_version: footprint?.version ?? "",
    }));
    const models = await Promise.all(modelsOf(opened, footprint).map(async (file) => ({ name: file.path.split("/").pop()!, content: await file.read() })));
    for (const { name, content } of models) form.append("files", content, name);
    const response = await fetchApi("/api/catalog/import-sessions/local-part", { method: "POST", body: form });
    if (!response.ok) throw new Error(await readApiError(response, "Could not propose this part"));
    return ((await response.json()) as { id: string }).id;
}
