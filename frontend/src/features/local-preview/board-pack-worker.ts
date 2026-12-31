import init, { materializeBoardPack } from "./prism-kicad-wasm/prism_kicad_materialize.js";

export interface BoardPackRequest {
    board: string;
    /** The project file, for its net classes. */
    project?: string;
}
export type BoardPackAnswer = { pack: Uint8Array<ArrayBuffer> } | { error: string };

/** Every part of the board, with the limits the server has. */
const REQUEST = JSON.stringify({
    type: "kicad_monkey.materialization.request",
    version: "a0",
    products: ["components", "copper", "dielectric", "holes", "paste", "silkscreen", "solder_mask"],
    tile_size_nm: 10_000_000,
    max_source_bytes: String(2 ** 32),
    max_operations: 5_000_000,
    max_points: 2 ** 32 - 1,
    net_keys: [],
    slice_keys: [],
});

const scope = self as unknown as { onmessage: (event: MessageEvent<BoardPackRequest>) => void; postMessage: (answer: BoardPackAnswer, transfer?: Transferable[]) => void };

scope.onmessage = async ({ data }) => {
    try {
        await init();
        const pack = materializeBoardPack(data.board, data.project, REQUEST) as Uint8Array<ArrayBuffer>;
        scope.postMessage({ pack }, [pack.buffer]);
    } catch (error) {
        scope.postMessage({ error: error instanceof Error ? error.message : String(error) });
    }
};
