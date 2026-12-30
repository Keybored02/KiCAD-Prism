import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { FileDialog } from "./file-dialog";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function show(content: string | null) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
        url === "/sim/amp.sch" && content !== null ? new Response(content) : Response.json({ detail: "File not found" }, { status: 404 })));
    render(<FileDialog path="sim/amp.sch" fileUrl={(path) => `/${path}`} onClose={vi.fn()} />);
}

it("draws a circuit, names the symbols it does not have, and zooms", async () => {
    show("v 20200319 2\nN 0 0 1000 0 4\nC 0 0 1 0 0 mystery.sym\nT 0 500 9 10 1 0 0 0 1\nHello\n");
    const circuit = await screen.findByRole("img", { name: "Circuit amp.sch" });
    expect(screen.getByText("Hello")).toBeTruthy();
    expect(screen.getByText("Symbols not in the repository, shown as boxes: mystery.sym")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();

    const width = () => Number(circuit.getAttribute("viewBox")?.split(" ")[2]);
    const whole = width();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(width()).toBeLessThan(whole);
    fireEvent.click(screen.getByRole("button", { name: "Fit circuit" }));
    expect(width()).toBe(whole);
});

it("shows a file it cannot draw as text", async () => {
    show("EESchema Schematic File Version 4\n");
    expect(await screen.findByRole("region", { name: "File text" })).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
});

it("says why a circuit cannot be opened", async () => {
    show(null);
    expect((await screen.findByRole("alert")).textContent).toBe("File not found");
});

it("says that a circuit is empty", async () => {
    show("v 20200319 2\n");
    expect(await screen.findByText("This circuit is empty.")).toBeTruthy();
});
