import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { TextFileDialog } from "./text-file-dialog";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function show(response: Response) {
    vi.stubGlobal("fetch", vi.fn(async () => response));
    const calls = { onDownload: vi.fn(), onClose: vi.fn() };
    render(<TextFileDialog name="ad8051.lib" url="/files/ad8051.lib" {...calls} />);
    return calls;
}

it("shows the text with a number beside each line", async () => {
    const { onDownload, onClose } = show(new Response("* AD8051\r\n.SUBCKT AD8051 1 2\r\n.ENDS\r\n"));
    const text = await screen.findByRole("region", { name: "File text" });
    expect([...text.querySelectorAll("pre")].map((pre) => pre.textContent)).toEqual([
        "1\n2\n3", "* AD8051\n.SUBCKT AD8051 1 2\n.ENDS",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(onDownload).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
});

it("shows the start of a very long file, and says so", async () => {
    show(new Response("R1 1 0 1k\n".repeat(20_001)));
    expect(await screen.findByText(/The first 20,000 of 20,001 lines/)).toBeTruthy();
    expect(screen.getByRole("region").querySelector("pre")?.textContent?.endsWith("\n20000")).toBe(true);
});

it.each([
    ["a binary file", new Response(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 8, 1])), "This file is not text. Download it to open it."],
    ["a missing file", Response.json({ detail: "Asset not found" }, { status: 404 }), "Asset not found"],
])("says why %s cannot be read", async (_name, response, message) => {
    show(response);
    expect((await screen.findByRole("alert")).textContent).toBe(message);
});

it("says that a file is empty", async () => {
    show(new Response(""));
    expect(await screen.findByText("This file is empty.")).toBeTruthy();
});
