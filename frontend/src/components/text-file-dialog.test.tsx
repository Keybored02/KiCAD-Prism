import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { TextFileDialog } from "./text-file-dialog";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function show(response: Response, name = "ad8051.lib") {
    vi.stubGlobal("fetch", vi.fn(async () => response));
    const calls = { onDownload: vi.fn(), onClose: vi.fn() };
    render(<TextFileDialog name={name} url={`/files/${name}`} {...calls} />);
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

it("shows a CSV file as a table", async () => {
    show(new Response("Ref;Value;Note\nR1;4,7k;\nR2;10k"), "bom.csv");
    const table = await screen.findByRole("table");
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Ref", "Value", "Note"]);
    expect(within(table).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["R1", "4,7k", "", "R2", "10k", ""]);
});

it("shows the start of a very long table, and says so", async () => {
    show(new Response("t,v\n" + "0,1\n".repeat(2_001)), "sim.csv");
    expect(await screen.findByText(/The first 2,000 of 2,001 rows/)).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(2_001);
});

it("shows a CSV file without columns as text", async () => {
    show(new Response("only one column\n"), "note.csv");
    expect(await screen.findByRole("region", { name: "File text" })).toBeTruthy();
});

it("says that a file is empty", async () => {
    show(new Response(""));
    expect(await screen.findByText("This file is empty.")).toBeTruthy();
});
