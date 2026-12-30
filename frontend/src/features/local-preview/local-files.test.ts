import { expect, it } from "vitest";

import { zip } from "@/test/zip";
import { filesFromDrop, filesFromInput, MAX_FILES, type LocalFiles } from "./local-files";

type Tree = { [name: string]: string | Uint8Array<ArrayBuffer> | Tree };

function entry(name: string, content: Tree[string], parent = ""): FileSystemEntry {
    const fullPath = `${parent}/${name}`;
    if (typeof content === "string" || content instanceof Uint8Array) {
        return { name, fullPath, isFile: true, isDirectory: false, file: (done: (file: File) => void) => done(new File([content], name)) } as unknown as FileSystemEntry;
    }
    return {
        name, fullPath, isFile: false, isDirectory: true,
        createReader: () => {
            // As Chrome does: a part at a time, then an empty one.
            const parts = Object.entries(content).map(([child, value]) => [entry(child, value, fullPath)]);
            return { readEntries: (done: (part: FileSystemEntry[]) => void) => done(parts.shift() ?? []) };
        },
    } as unknown as FileSystemEntry;
}

const drop = (tree: Tree) => filesFromDrop({
    items: Object.entries(tree).map(([name, content]) => ({ webkitGetAsEntry: () => entry(name, content) })),
} as unknown as DataTransfer);
const paths = ({ files }: LocalFiles) => files.map((file) => file.path).sort();

it("reads a dropped folder without Git's files, and leaves the ZIPs in it closed", async () => {
    const opened = await drop({ board: {
        "board.kicad_pro": "{}", "_autosave-board.kicad_sch": "", ".git": { HEAD: "ref" },
        sheets: { "a.kicad_sch": "(kicad_sch)" }, "board-backups": { "old.zip": zip({ "x.kicad_pcb": "" }) },
    } });
    expect(opened.name).toBe("board");
    expect(paths(opened)).toEqual(["board/board-backups/old.zip", "board/board.kicad_pro", "board/sheets/a.kicad_sch"]);
    const sheet = opened.files.find((file) => file.path.endsWith("a.kicad_sch"))!;
    expect(await (await sheet.read()).text()).toBe("(kicad_sch)");
});

it("opens a ZIP, and keeps several apart", async () => {
    const files = zip({ "main/a.kicad_pcb": "(kicad_pcb)", "main/.git/HEAD": "ref", "__MACOSX/a": "" });
    expect(paths(await drop({ "design.zip": files }))).toEqual(["main/a.kicad_pcb"]);
    expect(paths(await drop({ "one.zip": files, "two.ZIP": files }))).toEqual(["one.zip/main/a.kicad_pcb", "two.ZIP/main/a.kicad_pcb"]);
});

it("reads the files chosen with the button, with their folder when there is one", async () => {
    const inFolder = Object.defineProperty(new File(["{}"], "a.kicad_pro"), "webkitRelativePath", { value: "board/a.kicad_pro" });
    expect(await filesFromInput([inFolder] as unknown as FileList)).toMatchObject({ name: "board", files: [{ path: "board/a.kicad_pro", size: 2 }] });
    const loose = await filesFromInput([new File([""], "a.kicad_pcb"), new File([""], "a.kicad_sch")] as unknown as FileList);
    expect(loose.name).toBe("2 files");
});

it("takes a file that another program gives without a folder", async () => {
    const items = [{ webkitGetAsEntry: () => null, getAsFile: () => new File([""], "a.kicad_pcb") }, { webkitGetAsEntry: () => null, getAsFile: () => null }];
    expect(paths(await filesFromDrop({ items } as unknown as DataTransfer))).toEqual(["a.kicad_pcb"]);
});

it("says so when there is nothing to open", async () => {
    await expect(drop({ empty: {} })).rejects.toThrow("There are no files here.");
});

it("refuses more files than it can list", async () => {
    const file = new File([""], "a.txt");
    await expect(filesFromInput(Array.from({ length: MAX_FILES + 1 }, () => file) as unknown as FileList)).rejects.toThrow("more than 20,000 files");
});
