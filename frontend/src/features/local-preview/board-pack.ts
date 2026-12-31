import type { EcadSource } from "@/lib/ecad-viewer";
import type { BoardPackAnswer, BoardPackRequest } from "./board-pack-worker";
import { children, formsAt, parse, valueOf } from "./kicad-text";
import type { LocalFile } from "./local-files";
import { partsOf } from "./parts-glb";

/** What the 3D viewer draws a board from. An imported project has it from the server. */
export interface LocalBoard3d {
    pack: Uint8Array<ArrayBuffer>;
    looks: ReturnType<typeof boardLooks>;
    /** The bodies of the parts, null when the project has no 3D export. */
    parts: Blob | null;
}

/** The colours of the board, from its stackup. The viewer has its own for the ones it does not set. */
export function boardLooks(board: string) {
    const setup = parse(formsAt(board, "setup", 2).next().value ?? "");
    const [stackup = []] = children(setup, "stackup");
    const layers = children(stackup, "layer").map((layer) => ({ name: String(layer[1]), color: valueOf(layer, "color") }));
    const mask = (name: string) => layers.find((layer) => layer.name === name)?.color ?? "";
    return { layers, maskColors: { front: mask("F.Mask"), back: mask("B.Mask") }, settings: { copperFinish: valueOf(stackup, "copper_finish") } };
}

/** Makes the 3D data of a board in a worker, which takes its memory with it when it is done. */
function packOf([board, ...others]: readonly EcadSource[]): Promise<LocalBoard3d["pack"]> {
    const worker = new Worker(new URL("./board-pack-worker.ts", import.meta.url), { type: "module" });
    const project = others.find(({ filename }) => filename.endsWith(".kicad_pro"))?.content;
    return new Promise<LocalBoard3d["pack"]>((resolve, reject) => {
        worker.onmessage = ({ data }: MessageEvent<BoardPackAnswer>) => {
            if ("pack" in data) resolve(data.pack);
            else reject(new Error(data.error));
        };
        worker.onerror = () => reject(new Error("This browser could not start the 3D view."));
        worker.postMessage({ board: board.content, project } satisfies BoardPackRequest);
    }).finally(() => worker.terminate());
}

/** `exported` is the board's 3D export from KiCad, if there is one. */
export async function makeBoard3d(sources: readonly EcadSource[], exported?: LocalFile): Promise<LocalBoard3d> {
    const board = sources[0].content;
    const [pack, parts] = await Promise.all([packOf(sources), exported ? exported.read().then((glb) => partsOf(glb, board)) : null]);
    return { pack, looks: boardLooks(board), parts };
}

/** What the viewer opens, from the addresses of its parts in this page. */
export function board3dBundle(pack: string, stackup: string, parts: string | null): string {
    // Without a cache key the viewer keeps nothing of it in the browser's storage.
    return JSON.stringify({
        schema: "prism.viewer_3d.analytic.a0",
        asset_base: `${window.location.origin}/`,
        readiness: { stage: "semantic-ready", progress: 100 },
        assets: { analytic_pack: pack, stackup, ...(parts && { components_glb: parts }) },
    });
}
