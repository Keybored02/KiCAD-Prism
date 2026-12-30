import type { EcadSource } from "@/lib/ecad-viewer";
import { fetchApi, readApiError } from "@/lib/api";

const SHEET_FILE = /\(property\s+"Sheet\s?file"\s+"((?:[^"\\]|\\.)*)"/g;

export interface SchematicFile {
    /** The schematic first, then its sheets and its project file, named from its folder. */
    sources: EcadSource[];
    /** Sheets it names that could not be read. */
    missing: string[];
}

export const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

/** `name`, as written in a file of `folder`, without `.` and with `..` followed where it can be. */
export function joinPath(folder: string, name: string): string {
    const parts: string[] = [];
    for (const part of `${folder}${name}`.split("/")) {
        if (part === ".." && parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop();
        else if (part && part !== ".") parts.push(part);
    }
    return parts.join("/");
}

/** The sheets a schematic names, from the folder it is in. */
export function sheetsIn(sheet: EcadSource): string[] {
    return [...sheet.content.matchAll(SHEET_FILE)]
        .map((match) => joinPath(folderOf(sheet.filename), match[1].replace(/\\(["\\])/g, "$1")));
}

/** The sheets below `root`, each read once however often it is used. */
export async function readSheets(
    root: EcadSource,
    read: (filename: string) => Promise<EcadSource | null>,
): Promise<{ sheets: EcadSource[]; missing: string[] }> {
    const sheets: EcadSource[] = [];
    const missing: string[] = [];
    const asked = new Set([root.filename]);
    let level = [root];
    while (level.length > 0) {
        const names = [...new Set(level.flatMap(sheetsIn))].filter((sheet) => !asked.has(sheet));
        names.forEach((sheet) => asked.add(sheet));
        const found = await Promise.all(names.map(read));
        level = found.filter((sheet) => sheet !== null);
        sheets.push(...level);
        missing.push(...names.filter((_name, index) => found[index] === null));
    }
    return { sheets, missing };
}

/** Reads a schematic that is not the project's own, with the files KiCad would open with it. */
export async function readSchematicFile(
    path: string,
    fileUrl: (path: string) => string,
    signal: AbortSignal,
): Promise<SchematicFile> {
    const folder = folderOf(path);
    const name = path.slice(folder.length);
    const read = async (filename: string): Promise<EcadSource | null> => {
        const response = await fetchApi(fileUrl(`${folder}${filename}`), { signal });
        return response.ok ? { filename, content: await response.text() } : null;
    };

    const settings = read(name.replace(/\.kicad_sch$/i, ".kicad_pro"));
    // Awaited last: a failure above it must not leave this one unhandled.
    settings.catch(() => undefined);
    const response = await fetchApi(fileUrl(path), { signal });
    if (!response.ok) throw new Error(await readApiError(response, "Failed to open the schematic"));
    const root = { filename: name, content: await response.text() };
    if (!root.content.trimStart().startsWith("(kicad_sch")) {
        throw new Error("This file is not a KiCad schematic. Download it to open it.");
    }

    const { sheets, missing } = await readSheets(root, read);
    const project = await settings;
    return { sources: project ? [root, project, ...sheets] : [root, ...sheets], missing };
}
