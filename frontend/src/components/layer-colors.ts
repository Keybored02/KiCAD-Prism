import type { EcadViewerState } from "@/lib/ecad-viewer";

/** Layer name to swatch color, as the board viewer draws them. For `useEcadViewer`, with `sameLayerColors`. */
export function selectLayerColors(state: EcadViewerState): Record<string, string> {
    return Object.fromEntries(
        (state.pcbViewState?.layers ?? []).map((layer) => [layer.name, layer.color]),
    );
}

export function sameLayerColors(a: Record<string, string>, b: Record<string, string>): boolean {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((key) => a[key] === b[key]);
}
