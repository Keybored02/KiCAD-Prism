import { describe, expect, it } from "vitest";
import { documentationFileUrl, documentationImageUrl, documentationLinkPath, readmeLinkUrl } from "./documentation-links";

/** The path the server is asked for. */
function asked(documentPath: string, src: string): string | null {
    const url = documentationImageUrl("p1", documentPath, src) ?? "";
    return new URL(url, "http://prism").searchParams.get("path");
}

describe("documentationFileUrl", () => {
    it("names the file from the documentation folder, at the commit when there is one", () => {
        expect(documentationFileUrl("p1", "a&b/pin #1.pdf")).toBe("/api/projects/p1/docs/file?path=a%26b%2Fpin+%231.pdf");
        expect(documentationFileUrl("p1", "a.pdf", "c0ffee")).toBe("/api/projects/p1/docs/file?path=a.pdf&commit=c0ffee");
    });
});

describe("documentationImageUrl", () => {
    it("reads the source from the folder of the document", () => {
        expect(asked("guide.md", "img/top.png")).toBe("img/top.png");
        expect(asked("part/guide.md", "top.png")).toBe("part/top.png");
        expect(asked("guide.md", "../images/top.png")).toBe("../images/top.png");
    });

    it("starts from the repository when the source begins with /", () => {
        expect(asked("part/guide.md", "/images/top%20side.png")).toBe("/images/top side.png");
    });

    it("decodes the name and drops what follows it", () => {
        expect(asked("guide.md", "top%20side.png?raw=true")).toBe("top side.png");
        expect(asked("guide.md", "50%.png#half")).toBe("50%.png");
    });

    it("leaves addresses outside the repository alone", () => {
        for (const src of ["https://example.com/a.png", "//example.com/a.png", "data:image/png;base64,AA"]) {
            expect(documentationImageUrl("p1", "guide.md", src)).toBe(src);
        }
        expect(documentationImageUrl("p1", "guide.md", undefined)).toBeUndefined();
        expect(asked("guide.md", "http-flow.png")).toBe("http-flow.png");
    });
});

describe("documentationLinkPath", () => {
    it.each([
        ["part/guide.md", "./img/../report.html?x=1#top", "part/report.html"],
        ["part/guide.md", "../notes%20v2.md", "notes v2.md"],
        ["guide.md", "../README.md", "../README.md"],
        ["part/guide.md", "/hw/fab.pdf", "/hw/fab.pdf"],
        ["guide.md", "#pinout", undefined],
        ["guide.md", "https://example.com/a.pdf", undefined],
        ["guide.md", "mailto:a@example.com", undefined],
        ["guide.md", undefined, undefined],
    ])("in %s, %s names %s", (document, href, path) => {
        expect(documentationLinkPath(document, href)).toBe(path);
    });
});

describe("readmeLinkUrl", () => {
    it("serves a file of the project at the revision, and leaves the other links alone", () => {
        expect(readmeLinkUrl("p1", "docs/my report.html#a", "c0ffee")).toBe(
            "/api/projects/p1/asset/docs/my%20report.html?commit=c0ffee",
        );
        expect(readmeLinkUrl("p1", "/docs/a.png")).toBe("/api/projects/p1/asset/docs/a.png");
        expect(readmeLinkUrl("p1", "../other/a.png")).toBeUndefined();
        expect(readmeLinkUrl("p1", "https://example.com")).toBeUndefined();
        expect(readmeLinkUrl("p1", "#usage")).toBeUndefined();
    });
});
