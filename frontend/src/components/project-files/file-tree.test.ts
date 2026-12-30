import { describe, expect, it } from "vitest";

import { buildTree, findFiles, foldersAround, inProject, projectFileContentUrl, projectFileOf, type FileNode, type ProjectFile } from "./file-tree";

const files = (...paths: string[]): ProjectFile[] =>
    paths.map((path) => ({ path, kind: "file", size: 1, commit: null, available: true }));

const outline = (nodes: FileNode[]): unknown[] =>
    nodes.map((node) => node.file ? node.name : [node.name, ...outline(node.children)]);

describe("the tree of files", () => {
    it("puts folders first, and names with numbers in their order", () => {
        const tree = buildTree(files("b10.txt", "b2.txt", "A.txt", "sim/x/run.cir", "sim/a.cir", "case/lid.step"));
        expect(outline(tree)).toEqual([["case", "lid.step"], ["sim", ["x", "run.cir"], "a.cir"], "A.txt", "b2.txt", "b10.txt"]);
        expect(foldersAround("sim/x/run.cir")).toEqual(["sim", "sim/x"]);
        expect(foldersAround("A.txt")).toEqual([]);
    });

    it("finds a file by the words of its path, names before folders", () => {
        const all = files("step/readme.md", "case/Lid.STEP", "case/lid.txt");
        expect(findFiles(all, "step").map((file) => file.path)).toEqual(["case/Lid.STEP", "step/readme.md"]);
        expect(findFiles(all, "case lid").map((file) => file.path)).toEqual(["case/Lid.STEP", "case/lid.txt"]);
    });

    it("tells a path of the project from one outside it", () => {
        expect(inProject("hw", "hw/a.txt")).toBe("a.txt");
        expect(inProject("hw", "hw-old/a.txt")).toBeNull();
        expect(inProject("", "a.txt")).toBe("a.txt");
    });

    it("knows the project file, when the folder has only one", () => {
        const listing = (...paths: string[]) => ({ resolved_commit: "abc", folder: "hw", project_folder: "hw", files: files(...paths), commits: [] });
        expect(projectFileOf(listing("main.kicad_pro", "test/main.kicad_pro"))).toBe("hw/main.kicad_pro");
        expect(projectFileOf(listing("main.kicad_pro", "other.kicad_pro"))).toBeNull();
        expect(projectFileOf({ ...listing("top.kicad_pro", "main/main.kicad_pro", "other/other.kicad_pro"), project_folder: "hw/main" }))
            .toBe("hw/main/main.kicad_pro");
    });

    it("reads a file that a document names from the top of the repository", () => {
        const listing = { resolved_commit: "abc", folder: "hw", project_folder: "hw", files: [], commits: [] };
        const pathOf = (path: string) => new URL(projectFileContentUrl("p1", listing, path), "http://x").searchParams.get("path");
        expect(pathOf("docs/a b.png")).toBe("docs/a b.png");
        expect(pathOf("/hw/docs/a.png")).toBe("docs/a.png");
        expect(pathOf("/other/a.png")).toBe("/other/a.png");
        expect(projectFileContentUrl("p1", { ...listing, folder: "" }, "/other/a.png")).toContain("path=other%2Fa.png&commit=abc&folder=");
    });
});
