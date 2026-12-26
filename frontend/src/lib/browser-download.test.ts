// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { startBrowserDownload } from "./browser-download";

it("asks the browser to save the file in the same tab, and leaves nothing behind", () => {
    const asked: (string | null)[][] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        asked.push([this.getAttribute("href"), this.download, this.target]);
    });
    startBrowserDownload("/api/a.pdf", "a.pdf");
    expect(asked).toEqual([["/api/a.pdf", "a.pdf", ""]]);
    expect(document.querySelector("a")).toBeNull();
    click.mockRestore();
});
