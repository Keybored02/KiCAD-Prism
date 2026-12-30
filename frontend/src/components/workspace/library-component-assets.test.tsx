import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { CatalogAsset, CatalogComponent } from "@/types/catalog";
import { AssetsPanel } from "./library-component-assets";

vi.mock("@/components/repository-models/model-viewport", () => ({ ModelViewport: ({ name }: { name: string }) => <div data-testid="model">{name}</div> }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const asset = (asset_type: CatalogAsset["asset_type"], name: string) => ({
    id: `id-${name}`, asset_type, name, required: false, size_bytes: 9, sha256: "", content_type: "", target_library: "", target_name: name,
}) as CatalogAsset;

it("opens the text of a SPICE model from its name", async () => {
    const fetch = vi.fn(async () => new Response(".SUBCKT AD8051 1 2"));
    vi.stubGlobal("fetch", fetch);
    const onDownload = vi.fn();
    const model = asset("spice", "ad8051.lib");
    render(
        <AssetsPanel
            component={{ id: "c1", name: "AD8051", representations: [], validation: { enabled: false }, assets: [model, asset("3dmodel", "sot23.step")] } as unknown as CatalogComponent}
            canMutate={false} busyAction="" onAttach={vi.fn()} onDetachAsset={vi.fn()} onDownload={onDownload}
            onRegeneratePreviews={vi.fn()} onValidate={vi.fn()} onRepresentationsChanged={vi.fn()}
        />,
    );
    fireEvent.click(screen.getByRole("button", { name: "ad8051.lib" }));
    expect((await screen.findByRole("region", { name: "File text" })).textContent).toContain(".SUBCKT AD8051 1 2");
    expect(fetch).toHaveBeenCalledWith("/api/catalog/assets/id-ad8051.lib/content", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(onDownload).toHaveBeenCalledWith(model);
});

it("opens a 3D model from its name, and not a symbol", async () => {
    const fetch = vi.fn(async () => new Response("glTF"));
    vi.stubGlobal("fetch", fetch);
    render(
        <AssetsPanel
            component={{ id: "c1", name: "AD8051", representations: [], validation: { enabled: false }, assets: [asset("symbol", "ad8051.kicad_sym"), asset("3dmodel", "sot23.step")] } as unknown as CatalogComponent}
            canMutate={false} busyAction="" onAttach={vi.fn()} onDetachAsset={vi.fn()} onDownload={vi.fn()}
            onRegeneratePreviews={vi.fn()} onValidate={vi.fn()} onRepresentationsChanged={vi.fn()}
        />,
    );
    expect(screen.queryByRole("button", { name: "ad8051.kicad_sym" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "sot23.step" }));
    expect((await screen.findByTestId("model")).textContent).toBe("sot23.step");
    expect(fetch).toHaveBeenCalledWith("/api/catalog/assets/id-sot23.step/content", expect.anything());
});
