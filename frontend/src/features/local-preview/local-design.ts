import type { EcadSource } from "@/lib/ecad-viewer";
import { folderOf, joinPath, readSheets, sheetsIn } from "@/lib/schematic-file";
import type { LocalFile, LocalFiles } from "./local-files";

/** A KiCad project, or a board or schematic without one. Its files have the same name in the same folder. */
export interface LocalDesign {
    /** Its path without the ending. */
    path: string;
    name: string;
    project?: LocalFile;
    schematic?: LocalFile;
    board?: LocalFile;
}

const KIND = { kicad_pro: "project", kicad_sch: "schematic", kicad_pcb: "board" } as const;
const KICAD_FILE = /^(.+)\.(kicad_pro|kicad_sch|kicad_pcb)$/;

/** Reads files by their path, whatever its capitals: KiCad on Windows writes them as it likes. */
function finder({ files }: LocalFiles) {
    const byPath = new Map(files.map((file) => [file.path.toLowerCase(), file]));
    return (path: string) => byPath.get(path.toLowerCase());
}

export async function textOf(file: LocalFile): Promise<string> {
    let content: Blob;
    try {
        content = await file.read();
        return await content.text();
    } catch (cause) {
        // The browser refuses a file that changed after it was chosen.
        if (cause instanceof DOMException) throw new Error(`${file.path} changed or moved. Open the files again.`);
        throw cause;
    }
}

const depth = (path: string) => path.split("/").length;

/** The designs in the files, projects first and the outermost first. */
export async function findDesigns(opened: LocalFiles): Promise<LocalDesign[]> {
    const byPath = new Map<string, LocalDesign>();
    for (const file of opened.files) {
        const match = KICAD_FILE.exec(file.path);
        if (!match) continue;
        const [, path, ending] = match;
        const design = byPath.get(path) ?? { path, name: path.slice(folderOf(path).length) };
        byPath.set(path, { ...design, [KIND[ending as keyof typeof KIND]]: file });
    }
    const all = [...byPath.values()].filter((design) => design.schematic || design.board);
    let designs = all.filter((design) => design.project || design.board);
    if (!designs.some((design) => design.schematic)) {
        // Loose schematics: the ones that are not a sheet of another.
        const loose = all.filter((design) => !design.project && !design.board);
        const named = await Promise.all(loose.map(async ({ schematic }) =>
            sheetsIn({ filename: schematic!.path, content: await textOf(schematic!) })));
        const sheets = new Set(named.flat().map((path) => path.toLowerCase()));
        designs = [...designs, ...loose.filter(({ schematic }) => !sheets.has(schematic!.path.toLowerCase()))];
    }
    return designs.sort((a, b) =>
        Number(Boolean(b.project)) - Number(Boolean(a.project))
        || depth(a.path) - depth(b.path)
        || a.path.localeCompare(b.path));
}

function drawingSheetIn(project: string): string | null {
    try {
        const settings = JSON.parse(project);
        const named = settings.schematic?.page_layout_descr_file || settings.pcbnew?.page_layout_descr_file;
        return typeof named === "string" && named ? named.replace(/\\/g, "/").replace(/^\$\{KIPRJMOD\}\//, "") : null;
    } catch {
        // KiCad's own settings are used instead.
        return null;
    }
}

/** The project file and its drawing sheet, which the viewer needs with either document. */
async function readSettings(design: LocalDesign, find: ReturnType<typeof finder>): Promise<EcadSource[]> {
    if (!design.project) return [];
    const project = await textOf(design.project);
    const named = drawingSheetIn(project);
    const sheet = named ? find(joinPath(folderOf(design.path), named)) : undefined;
    return [
        { filename: `${design.name}.kicad_pro`, content: project },
        ...(named && sheet ? [{ filename: named, content: await textOf(sheet) }] : []),
    ];
}

async function readDocument(file: LocalFile, start: string): Promise<EcadSource> {
    const filename = file.path.slice(folderOf(file.path).length);
    const content = await textOf(file);
    // A Git LFS pointer has the name of the file it stands for.
    if (content.startsWith("version https://git-lfs")) {
        throw new Error(`${filename} is a Git LFS pointer. Run "git lfs pull" in the repository and open it again.`);
    }
    if (!content.trimStart().startsWith(start)) throw new Error(`${filename} is not a file from KiCad 6 or later.`);
    return { filename, content };
}

export interface LocalSchematic {
    /** The first sheet, then the project's settings and the other sheets. */
    sources: EcadSource[];
    /** Sheets that are not among the files. */
    missing: string[];
}

export async function readLocalSchematic(opened: LocalFiles, design: LocalDesign): Promise<LocalSchematic> {
    const find = finder(opened);
    const folder = folderOf(design.path);
    const [root, settings] = await Promise.all([readDocument(design.schematic!, "(kicad_sch"), readSettings(design, find)]);
    const { sheets, missing } = await readSheets(root, async (filename) => {
        const file = find(joinPath(folder, filename));
        return file ? { filename, content: await textOf(file) } : null;
    });
    return { sources: [root, ...settings, ...sheets], missing };
}

/** The 3D export of the board, by the name KiCad gives it. */
export const exportOf = (opened: LocalFiles, design: LocalDesign) => finder(opened)(`${design.path}.glb`);

export async function readLocalBoard(opened: LocalFiles, design: LocalDesign): Promise<EcadSource[]> {
    const [board, settings] = await Promise.all([
        readDocument(design.board!, "(kicad_pcb"), readSettings(design, finder(opened)),
    ]);
    return [board, ...settings];
}
