import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { forgetServerState } from "@/lib/server-state";
import { KiCadPluginCard } from "./kicad-plugin-card";

afterEach(() => {
  cleanup();
  forgetServerState(["kicad-plugin"]);
  vi.unstubAllGlobals();
});

function show(repository_url: string) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ download_url: "https://example.com/releases", repository_url })));
  render(<KiCadPluginCard />);
}

it("gives the address to add in KiCad", async () => {
  show("https://prism.example/api/plugin/repository.json");
  expect(await screen.findByText("https://prism.example/api/plugin/repository.json")).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
});

it("links the download when the server has no plugin to offer", async () => {
  show("");
  expect((await screen.findByRole("link")).getAttribute("href")).toBe("https://example.com/releases");
});
