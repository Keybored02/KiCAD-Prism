/* tslint:disable */
/* eslint-disable */

/**
 * An opened pack: its reader (header, binding and chunk directory, parsed
 * once) and holes, ready to lower slices.
 */
export class AnalyticPack {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * The plated holes' barrels, read by JavaScript as typed arrays.
     */
    barrelRecords(): BarrelRecords;
    /**
     * The binding entry of operation `index` as JSON, or `null`.
     */
    bindingJson(index: number): string;
    /**
     * The header (see [`Self::header_without_binding`]) as JSON.
     */
    headerJson(): string;
    /**
     * Lower slice `key`, flattening curves to within `tolerance_nm`.
     */
    lowerSlice(key: string, tolerance_nm: number): LoweredSliceRecords;
    constructor(bytes: Uint8Array);
    /**
     * Every operation's net in one call (see [`Self::operation_net_indices`]),
     * in place of one `bindingJson` per operation.
     */
    operationNetIndices(count: number): Uint32Array;
}

/**
 * The barrels of a pack: `barrels::BARREL_FLOATS` floats and
 * `barrels::BARREL_WORDS` words each.
 */
export class BarrelRecords {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    floats(): Float32Array;
    /**
     * Plated holes whose shape a barrel cannot take.
     */
    skipped(): number;
    words(): Uint32Array;
}

/**
 * One lowered slice, read by JavaScript as typed arrays.
 */
export class LoweredSliceRecords {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Region batches, `lower::BATCH_WORDS` words each.
     */
    batches(): Uint32Array;
    /**
     * Per contour edge, its region's operation index (`lower::EDGE_SUBTRACT`
     * set for a subtracting region).
     */
    contourEdgeOperations(): Uint32Array;
    /**
     * Region contour edges, (x0, y0, x1, y1) board millimetres each.
     */
    contourEdges(): Float32Array;
    /**
     * Region cover records, `lower::COVER_WORDS` words each.
     */
    covers(): Uint32Array;
    /**
     * The hole shape records the ranges name.
     */
    cutIndices(): Uint32Array;
    /**
     * Per contour edge, a (first, count) range into `cutIndices`.
     */
    edgeCuts(): Uint32Array;
    /**
     * Fan triangle vertices (x, y board millimetres).
     */
    fanVertices(): Float32Array;
    /**
     * The add shapes' outline edges, (x0, y0, x1, y1) board millimetres each.
     */
    outlineEdges(): Float32Array;
    /**
     * Per outline edge, its add shape's index among the adds.
     */
    outlineShapes(): Uint32Array;
    /**
     * Per add shape, a (first, count) range into `cutIndices`.
     */
    shapeCuts(): Uint32Array;
    /**
     * Shape records, `lower::SHAPE_WORDS` words each (subtracts first).
     */
    shapes(): Uint32Array;
    /**
     * Counts of material drawn approximately, as JSON.
     */
    statsJson(): string;
    subtractShapes(): number;
}

/**
 * Materialize a board (with its optional project file) for a JSON
 * `kicad_monkey.materialization.request` and return the packed encoding. A
 * board that states no stackup has KiCad's default one, as in a design bundle.
 */
export function materializeBoardPack(board: string, project: string | null | undefined, request_json: string): Uint8Array;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_analyticpack_free: (a: number, b: number) => void;
    readonly __wbg_barrelrecords_free: (a: number, b: number) => void;
    readonly __wbg_loweredslicerecords_free: (a: number, b: number) => void;
    readonly analyticpack_barrelRecords: (a: number) => number;
    readonly analyticpack_bindingJson: (a: number, b: number) => [number, number, number, number];
    readonly analyticpack_headerJson: (a: number) => [number, number, number, number];
    readonly analyticpack_lowerSlice: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly analyticpack_new: (a: number, b: number) => [number, number, number];
    readonly analyticpack_operationNetIndices: (a: number, b: number) => [number, number];
    readonly barrelrecords_floats: (a: number) => [number, number];
    readonly barrelrecords_words: (a: number) => [number, number];
    readonly loweredslicerecords_batches: (a: number) => [number, number];
    readonly loweredslicerecords_contourEdgeOperations: (a: number) => [number, number];
    readonly loweredslicerecords_contourEdges: (a: number) => [number, number];
    readonly loweredslicerecords_covers: (a: number) => [number, number];
    readonly loweredslicerecords_cutIndices: (a: number) => [number, number];
    readonly loweredslicerecords_edgeCuts: (a: number) => [number, number];
    readonly loweredslicerecords_fanVertices: (a: number) => [number, number];
    readonly loweredslicerecords_outlineEdges: (a: number) => [number, number];
    readonly loweredslicerecords_outlineShapes: (a: number) => [number, number];
    readonly loweredslicerecords_shapeCuts: (a: number) => [number, number];
    readonly loweredslicerecords_shapes: (a: number) => [number, number];
    readonly loweredslicerecords_statsJson: (a: number) => [number, number];
    readonly materializeBoardPack: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly barrelrecords_skipped: (a: number) => number;
    readonly loweredslicerecords_subtractShapes: (a: number) => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
