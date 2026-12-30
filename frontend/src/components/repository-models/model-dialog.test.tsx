import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { FileDialog } from "@/components/file-dialog";
import { forgetServerState } from "@/lib/server-state";

const viewport = vi.hoisted(() => vi.fn());
vi.mock("./model-viewport", () => ({ ModelViewport: (props: object) => { viewport(props); return <div data-testid="model" />; } }));

const download = vi.hoisted(() => vi.fn());
vi.mock("@/lib/browser-download", () => ({ startBrowserDownload: download }));

const fetch = vi.fn();
beforeEach(() => vi.stubGlobal("fetch", fetch));
afterEach(() => { cleanup(); forgetServerState([]); vi.unstubAllGlobals(); vi.resetAllMocks(); });

const show = (path: string) => render(<FileDialog path={path} fileUrl={(file) => `/files/${file}`} onClose={vi.fn()} />);

it("has the server convert a STEP file", async () => {
    fetch.mockResolvedValueOnce(new Response("ISO-10303-21;")).mockResolvedValueOnce(new Response("glTF"));
    show("mechanical/case.stp");
    await screen.findByTestId("model");
    expect(fetch.mock.calls[0][0]).toBe("/files/mechanical/case.stp");
    expect(fetch.mock.calls[1][0]).toBe("/api/model-previews/step");
    expect(new TextDecoder().decode(fetch.mock.calls[1][1].body)).toBe("ISO-10303-21;");
    expect(viewport.mock.calls[0][0]).toMatchObject({ name: "case.stp", yUp: false });

    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(download).toHaveBeenCalledWith("/files/mechanical/case.stp", "case.stp");
});

it("draws a GLB as it is, with Y up", async () => {
    fetch.mockResolvedValue(new Response("glTF"));
    show("board.glb");
    await screen.findByTestId("model");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(viewport.mock.calls[0][0]).toMatchObject({ yUp: true });
});

it("converts the other formats in the page", async () => {
    fetch.mockResolvedValue(new Response("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3"));
    show("bracket.obj");
    await screen.findByTestId("model");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(viewport.mock.calls[0][0].blob.type).toBe("model/gltf-binary");
});

it("says why a model cannot be shown", async () => {
    fetch.mockImplementation(async () => new Response("not a model"));
    show("bracket.stl");
    expect((await screen.findByRole("alert")).textContent).toBe("This is not an STL file, or it is not complete.");
    cleanup();
    forgetServerState([]);
    show("board.glb");
    expect((await screen.findByRole("alert")).textContent).toBe("This GLB file is not a binary glTF model.");
});
