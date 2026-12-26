import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MarkdownDialog } from "./markdown-dialog";

const api = vi.hoisted(() => ({ fetchApi: vi.fn(), readApiError: vi.fn(async () => "File not found") }));
vi.mock("@/lib/api", () => api);
const download = vi.hoisted(() => ({ startBrowserDownload: vi.fn() }));
vi.mock("@/lib/browser-download", () => download);

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const text = (content: string) => ({ ok: true, text: async () => content });
const show = (path: string) => {
    const onClose = vi.fn();
    render(<MarkdownDialog path={path} fileUrl={(file) => `/files?path=${file}`} onClose={onClose} />);
    return onClose;
};

it("formats the document, with the images and files beside it", async () => {
    api.fetchApi.mockResolvedValue(text("# Bring-up\n\n![top](img/top.png) ![web](https://example.com/a.png) [report](../r.html)"));
    show("docs/guide.md");
    expect(await screen.findByRole("heading", { name: "Bring-up" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "top" }).getAttribute("src")).toBe("/files?path=docs/img/top.png");
    expect(screen.getByRole("img", { name: "web" }).getAttribute("src")).toBe("https://example.com/a.png");
    const report = screen.getByRole("link", { name: "report" });
    expect([report.getAttribute("href"), report.getAttribute("target")]).toEqual(["/files?path=r.html", "_blank"]);
});

it("follows a link to another document, and downloads the one shown", async () => {
    api.fetchApi.mockImplementation(async (url: string) => text(url.endsWith("b.md") ? "# Second" : "[next](b.md)"));
    show("docs/a.md");
    fireEvent.click(await screen.findByRole("button", { name: "next" }));
    expect(await screen.findByRole("heading", { name: "Second" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(download.startBrowserDownload).toHaveBeenCalledWith("/files?path=docs/b.md", "b.md");
});

it("says why a document cannot be read, and closes", async () => {
    api.fetchApi.mockResolvedValue({ ok: false, status: 404 });
    const onClose = show("gone.md");
    expect((await screen.findByRole("alert")).textContent).toBe("File not found");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
});
