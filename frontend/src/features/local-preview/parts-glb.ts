/** Every reference on a board, as KiCad 6 and later write it. */
const REFERENCE = /\((?:property "Reference"|fp_text reference) "([^"]+)"/g;
const HEADER_BYTES = 20;
const GLB = 0x46546c67;

interface Gltf {
    scenes?: { nodes?: number[] }[];
    nodes?: { name?: string; children?: number[] }[];
}

/**
 * The parts of a 3D export from KiCad, which names each one after its reference.
 * The viewer draws the board itself, so the export's own is left out.
 */
export async function partsOf(glb: Blob, board: string): Promise<Blob> {
    const header = new DataView(await glb.slice(0, HEADER_BYTES).arrayBuffer());
    if (header.byteLength < HEADER_BYTES || header.getUint32(0, true) !== GLB) throw new Error("its 3D export is not a GLB file");
    const rest = HEADER_BYTES + header.getUint32(12, true);
    const gltf = JSON.parse(await glb.slice(HEADER_BYTES, rest).text()) as Gltf;
    const references = new Set(Array.from(board.matchAll(REFERENCE), ([, reference]) => reference));
    const isPart = (node: number) => references.has(gltf.nodes?.[node]?.name ?? "");
    for (const scene of gltf.scenes ?? []) {
        for (const top of scene.nodes ?? []) {
            const node = gltf.nodes?.[top];
            if (node?.children && !isPart(top)) node.children = node.children.filter(isPart);
        }
    }
    const text = new TextEncoder().encode(JSON.stringify(gltf));
    // Each part of the file ends on a multiple of four bytes.
    const padding = " ".repeat((4 - (text.length % 4)) % 4);
    const length = text.length + padding.length;
    header.setUint32(12, length, true);
    header.setUint32(8, HEADER_BYTES + length + glb.size - rest, true);
    return new Blob([header, text, padding, glb.slice(rest)]);
}
