import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocumentationBrowser } from "./documentation-browser";

const api = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock("@/lib/api", () => api);
const download = vi.hoisted(() => ({ startBrowserDownload: vi.fn() }));
vi.mock("@/lib/browser-download", () => download);
vi.mock("@/components/markdown-content", () => ({ MarkdownContent: ({ content }: { content: string }) => <p>{content}</p> }));

const docFile = (path: string) => ({
    name: path.split("/").pop() ?? path,
    path,
    size: 42,
    is_dir: false,
    type: "md",
    modified_date: "",
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe("DocumentationBrowser", () => {
    it("renders an error state instead of 'No documentation found' when fetchJson fails", async () => {
        api.fetchJson.mockRejectedValueOnce(new Error("Docs endpoint failed"));

        render(<DocumentationBrowser projectId="p1" commit={"a".repeat(40)} />);

        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toContain("Docs endpoint failed");
        expect(screen.queryByText("No documentation found")).toBeNull();
    });

    it("clears the prior commit's tree when switching to a commit whose fetch fails", async () => {
        const commitA = "a".repeat(40);
        const commitB = "b".repeat(40);
        api.fetchJson
            .mockResolvedValueOnce([docFile("guide.md")])
            .mockRejectedValueOnce(new Error("Commit B unreadable"));

        const { rerender } = render(<DocumentationBrowser projectId="p1" commit={commitA} />);
        expect(await screen.findByText("guide.md")).toBeTruthy();

        rerender(<DocumentationBrowser projectId="p1" commit={commitB} />);

        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toContain("Commit B unreadable");
        expect(screen.queryByText("guide.md")).toBeNull();
        expect(screen.queryByText("No documentation found")).toBeNull();
    });

    it("says which document could not be opened, keeps the list and opens it on Retry", async () => {
        api.fetchJson
            .mockResolvedValueOnce([docFile("guide.md")])
            .mockRejectedValueOnce(new Error("Binary file cannot be decoded"))
            .mockResolvedValueOnce({ content: "Hello" });

        render(<DocumentationBrowser projectId="p1" />);
        fireEvent.click(await screen.findByRole("button", { name: "guide.md" }));

        const alert = await screen.findByRole("alert");
        expect(alert.textContent).toContain("Could not open guide.md: Binary file cannot be decoded");
        expect(screen.getByText("guide.md")).toBeTruthy();

        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
        expect(await screen.findByText("Hello")).toBeTruthy();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("shows the document asked for last", async () => {
        let finishFirst = (_: { content: string }) => {};
        api.fetchJson
            .mockResolvedValueOnce([docFile("first.md"), docFile("second.md")])
            .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
            .mockResolvedValueOnce({ content: "Second" });

        render(<DocumentationBrowser projectId="p1" />);
        const [first, second] = await screen.findAllByRole("button", { name: /\.md$/ });
        fireEvent.click(first);
        fireEvent.click(second);
        expect(await screen.findByText("Second")).toBeTruthy();

        finishFirst({ content: "First" });
        await waitFor(() => expect(screen.queryByText("First")).toBeNull());
        expect(screen.getByText("Second")).toBeTruthy();
    });

    it("shows a PDF in the page, at the revision selected", async () => {
        api.fetchJson.mockResolvedValueOnce([{ ...docFile("drawings"), is_dir: true }, docFile("drawings/Fab.PDF")]);
        render(<DocumentationBrowser projectId="p1" commit="c0ffee" />);
        fireEvent.click(await screen.findByRole("button", { name: "Expand drawings" }));
        fireEvent.click(screen.getByRole("button", { name: "Fab.PDF" }));

        expect(screen.getByTitle("Fab.PDF").getAttribute("src")).toBe(
            "/api/projects/p1/docs/file?path=drawings%2FFab.PDF&commit=c0ffee",
        );
        expect(api.fetchJson).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole("button", { name: "Close" }));
        expect(screen.getByText("drawings")).toBeTruthy();
    });

    it("keeps a PDF open when a document asked for before it arrives", async () => {
        let finish = (_: { content: string }) => {};
        api.fetchJson
            .mockResolvedValueOnce([docFile("guide.md"), docFile("fab.pdf")])
            .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
        render(<DocumentationBrowser projectId="p1" />);
        fireEvent.click(await screen.findByRole("button", { name: "guide.md" }));
        fireEvent.click(screen.getByRole("button", { name: "fab.pdf" }));

        finish({ content: "Guide" });
        await waitFor(() => expect(screen.getByTitle("fab.pdf")).toBeTruthy());
        expect(screen.queryByText("Guide")).toBeNull();
    });

    it("shows an image in the page and opens a web page in its own tab", async () => {
        api.fetchJson.mockResolvedValueOnce([docFile("board.png"), docFile("report.html")]);
        const open = vi.spyOn(window, "open").mockReturnValue(null);
        render(<DocumentationBrowser projectId="p1" />);

        fireEvent.click(await screen.findByRole("button", { name: "report.html" }));
        expect(open.mock.calls[0][0]).toBe("/api/projects/p1/docs/file?path=report.html");
        fireEvent.click(screen.getByRole("button", { name: "board.png" }));
        expect(screen.getByRole("img", { name: "board.png" }).getAttribute("src")).toBe(
            "/api/projects/p1/docs/file?path=board.png",
        );
        expect(open).toHaveBeenCalledTimes(1);
        open.mockRestore();
    });

    it("does not offer to open a file the page cannot show", async () => {
        api.fetchJson.mockResolvedValueOnce([docFile("model.FCStd")].map((file) => ({ ...file, type: "fcstd" })));
        render(<DocumentationBrowser projectId="p1" />);
        expect(await screen.findByText("model.FCStd")).toBeTruthy();
        expect(screen.queryByRole("button", { name: "model.FCStd" })).toBeNull();
        expect(screen.getByTitle("Download")).toBeTruthy();
    });

    it("downloads from the documentation folder, whatever it is called", async () => {
        api.fetchJson.mockResolvedValueOnce([docFile("guide.md")]);
        render(<DocumentationBrowser projectId="p1" commit="c0ffee" />);
        fireEvent.click(await screen.findByTitle("Download"));

        expect(download.startBrowserDownload).toHaveBeenCalledWith(
            "/api/projects/p1/docs/file?path=guide.md&commit=c0ffee", "guide.md",
        );
    });
});
