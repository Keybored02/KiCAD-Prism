import { afterEach, expect, it, vi } from "vitest";

import { boardLooks, makeBoard3d } from "./board-pack";
import { partsOf } from "./parts-glb";

afterEach(() => vi.unstubAllGlobals());

it("reads the colours of the board from its stackup", () => {
    const looks = boardLooks(`(kicad_pcb (layers (0 "F.Cu" signal)) (setup (stackup (layer "F.SilkS" (type "Top Silk Screen") (color "White"))
        (layer "F.Mask" (type "Top Solder Mask") (color "Black")) (layer "B.Mask" (color "Red")) (copper_finish "ENIG")) (pad_to_mask_clearance 0)))`);
    expect(looks.maskColors).toEqual({ front: "Black", back: "Red" });
    expect(looks.layers[0]).toEqual({ name: "F.SilkS", color: "White" });
    expect(looks.settings).toEqual({ copperFinish: "ENIG" });
    expect(boardLooks("(kicad_pcb)").maskColors).toEqual({ front: "", back: "" });
});

it("makes the 3D data in a worker and ends it, whether it works or not", async () => {
    const ended = vi.fn();
    const asked: unknown[] = [];
    const worker = (answer: object) => class {
        onmessage?: (event: { data: object }) => void;
        terminate = ended;
        postMessage(request: unknown) { asked.push(request); queueMicrotask(() => this.onmessage?.({ data: answer })); }
    };
    const sources = [{ filename: "a.kicad_pcb", content: "(kicad_pcb)" }, { filename: "a.kicad_pro", content: "{}" }];
    vi.stubGlobal("Worker", worker({ pack: new Uint8Array([1]) }));
    expect((await makeBoard3d(sources)).pack).toEqual(new Uint8Array([1]));
    expect(asked).toEqual([{ board: "(kicad_pcb)", project: "{}" }]);
    vi.stubGlobal("Worker", worker({ error: "no outline" }));
    await expect(makeBoard3d(sources)).rejects.toThrow("no outline");
    expect(ended).toHaveBeenCalledTimes(2);
});

it("takes the parts of a 3D export and leaves its board out", async () => {
    const gltf = {
        scenes: [{ nodes: [0] }],
        nodes: [{ children: [1, 2, 3] }, { name: "R1", children: [4] }, { name: "=>[0:1:1:2]", mesh: 0 }, { name: "U2" }, { name: "body", mesh: 1 }],
    };
    let text = JSON.stringify(gltf);
    text = text.padEnd(Math.ceil(text.length / 4) * 4);
    const header = new Uint32Array([0x46546c67, 2, 20 + text.length + 4, text.length, 0x4e4f534a]);
    const board = '(kicad_pcb (footprint "a" (property "Reference" "R1")) (footprint "b" (fp_text reference "U2" (at 0 0))))';

    const made = new Uint8Array(await (await partsOf(new Blob([header, text, "BIN!"]), board)).arrayBuffer());
    const view = new DataView(made.buffer);
    const length = view.getUint32(12, true);
    const kept = JSON.parse(new TextDecoder().decode(made.slice(20, 20 + length)));
    expect(kept.nodes[0].children).toEqual([1, 3]);
    expect(kept.nodes[1].children).toEqual([4]);
    expect(length % 4).toBe(0);
    expect(view.getUint32(8, true)).toBe(made.length);
    expect(new TextDecoder().decode(made.slice(20 + length))).toBe("BIN!");

    await expect(partsOf(new Blob(["version https://git-lfs.github.com/spec/v1"]), board)).rejects.toThrow("not a GLB file");
});
