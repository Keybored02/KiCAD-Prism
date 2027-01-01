import { gunzip } from "@/lib/archive";
import { readObj } from "./obj";
import { readPly } from "./ply";
import { readStl } from "./stl";
import type { TriangleMesh } from "./triangle-mesh";
import { readThreemf } from "./threemf";
import { readWrl } from "./wrl";

const READERS: Record<string, (bytes: Uint8Array<ArrayBuffer>) => TriangleMesh | Promise<TriangleMesh>> = {
    stl: readStl, obj: readObj, ply: readPly, "3mf": readThreemf, wrl: readWrl, wrz: async (bytes) => readWrl(await gunzip(bytes)),
};

/** Turns an STL, OBJ, PLY, 3MF or WRL file into the binary glTF that the 3D viewer draws, with Z up. */
export async function modelToGlb(name: string, bytes: Uint8Array<ArrayBuffer>): Promise<Blob> {
    const read = READERS[name.slice(name.lastIndexOf(".") + 1).toLowerCase()];
    if (!read) throw new Error("Prism cannot show this 3D format.");
    try {
        return (await read(bytes)).toGlb();
    } catch (error) {
        // A read past the end of the file.
        if (error instanceof RangeError || error instanceof TypeError) {
            throw new Error("This file cannot be read as a 3D model. It may not be complete.", { cause: error });
        }
        throw error;
    }
}
