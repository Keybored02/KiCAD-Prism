import { afterEach, expect, it, vi } from "vitest";

import { readCircuit } from "./read-circuit";

afterEach(() => vi.unstubAllGlobals());

function serve(files: Record<string, string>) {
    const fetch = vi.fn(async (url: string) =>
        url in files ? new Response(files[url]) : Response.json({ detail: "File not found" }, { status: 404 }));
    vi.stubGlobal("fetch", fetch);
    return fetch;
}

const open = (path: string) => readCircuit(path, (file) => `/${file}`, new AbortController().signal);
const CIRCUIT = "v 20200319 2\nC 0 0 1 0 0 mine.sym\n";
const SYMBOL = "v 20200319 2\nL 0 0 100 0 3 0 0 0 -1 -1\n";

it("finds symbols in the folders the circuit's settings name", async () => {
    serve({ "/sim/amp.sch": CIRCUIT, "/sim/gafrc": '(component-library "../parts")', "/parts/mine.sym": SYMBOL });
    expect((await open("sim/amp.sch"))?.missing).toEqual([]);
});

it("finds symbols in the usual folders, and asks no more for one it has", async () => {
    const fetch = serve({ "/amp.sch": CIRCUIT, "/sym/mine.sym": SYMBOL });
    expect((await open("amp.sch"))?.missing).toEqual([]);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/amp.sch", "/gafrc", "/mine.sym", "/sym/mine.sym"]);
});

it("draws the circuit without the symbols that are not there", async () => {
    serve({ "/amp.sch": CIRCUIT });
    expect((await open("amp.sch"))?.missing).toEqual(["mine.sym"]);
});

it("leaves a file of another program to be read as text", async () => {
    serve({ "/old.sch": "EESchema Schematic File Version 4\n" });
    expect(await open("old.sch")).toBeNull();
});

it("says why a circuit cannot be read", async () => {
    serve({});
    await expect(open("amp.sch")).rejects.toThrow("File not found");
});
