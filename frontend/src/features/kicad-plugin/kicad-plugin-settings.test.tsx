import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { forgetServerState } from "@/lib/server-state";
import { KiCadPluginSettings } from "./kicad-plugin-settings";

afterEach(() => {
    cleanup();
    forgetServerState(["kicad-plugin"]);
    vi.unstubAllGlobals();
});

function show(response: () => Response) {
    vi.stubGlobal("fetch", vi.fn(async () => response()));
    render(<KiCadPluginSettings />);
}

const plugin = (repository_url: string) => () => Response.json({ download_url: "https://example.com/releases", repository_url });

it("gives the address and the steps in KiCad", async () => {
    show(plugin("https://prism.example/api/plugin/repository.json"));
    expect(await screen.findByText("https://prism.example/api/plugin/repository.json")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.queryByRole("link")).toBeNull();
});

it("links the download when the server has no plugin to offer", async () => {
    show(plugin(""));
    expect((await screen.findByRole("link")).getAttribute("href")).toBe("https://example.com/releases");
});

it("says when the plugin cannot be read", async () => {
    show(() => new Response("{}", { status: 500 }));
    expect(await screen.findByRole("alert")).toBeTruthy();
});
