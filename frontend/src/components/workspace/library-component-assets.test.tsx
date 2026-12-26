import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { CatalogAsset, CatalogComponent } from "@/types/catalog";
import { AssetsPanel } from "./library-component-assets";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const asset = (asset_type: CatalogAsset["asset_type"], name: string) => ({
    id: `id-${name}`, asset_type, name, required: false, size_bytes: 9, sha256: "", content_type: "", target_library: "", target_name: name,
}) as CatalogAsset;

it("opens the text of a SPICE model from its name, and of no other file", async () => {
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
    expect(screen.queryByRole("button", { name: "sot23.step" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "ad8051.lib" }));
    expect((await screen.findByRole("region", { name: "File text" })).textContent).toContain(".SUBCKT AD8051 1 2");
    expect(fetch).toHaveBeenCalledWith("/api/catalog/assets/id-ad8051.lib/content", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(onDownload).toHaveBeenCalledWith(model);
});
