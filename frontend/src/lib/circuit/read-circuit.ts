import { fetchApi, readApiError } from "@/lib/api";
import { folderOf, joinPath } from "@/lib/schematic-file";
import { decodeText } from "@/lib/text-file";
import type { Drawing } from "./drawing";
import type { CircuitFormat } from "./formats";
import { gschem } from "./gschem";
import { ltspice } from "./ltspice";
import { qucs } from "./qucs";
import { xschem } from "./xschem";

const FORMATS: CircuitFormat[] = [gschem, ltspice, qucs, xschem];

/** More symbols than this are drawn as boxes: each may be asked for in several folders. */
const MAX_SYMBOLS = 100;
const MAX_BYTES = 20 * 1024 * 1024;

/** Draws the circuit in `path` with the symbols beside it, or null when no format knows the file. */
export async function readCircuit(path: string, fileUrl: (path: string) => string, signal: AbortSignal): Promise<Drawing | null> {
    const read = async (file: string): Promise<string | null> => {
        const response = await fetchApi(fileUrl(file), { signal });
        return response.ok ? decodeText(new Uint8Array(await response.arrayBuffer())) : null;
    };
    const response = await fetchApi(fileUrl(path), { signal });
    if (!response.ok) throw new Error(await readApiError(response, "Failed to open the circuit"));
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > MAX_BYTES) throw new Error("This file is too large to show. Download it to open it.");
    const content = decodeText(new Uint8Array(bytes));
    const format = content === null ? undefined : FORMATS.find((candidate) => candidate.matches(content));
    if (content === null || !format) return null;

    const folder = folderOf(path);
    const names = format.symbols(content).slice(0, MAX_SYMBOLS);
    const settings = format.settings && names.length > 0 ? await read(`${folder}${format.settings}`) : null;
    const folders = [...new Set(format.folders(settings ?? "").map((name) => joinPath(folder, name)))];
    const files = new Map<string, string>();
    for (const place of folders) {
        const asked = names.filter((name) => !files.has(name));
        // A folder that does not have the first few has none: the library's symbols are drawn without files.
        const found = await Promise.all(asked.map((name) => read(joinPath(place ? `${place}/` : "", name))));
        found.forEach((text, index) => { if (text !== null) files.set(asked[index], text); });
    }
    return format.draw(content, files);
}
