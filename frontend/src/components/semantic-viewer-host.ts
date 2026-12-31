import type { PrismSelection } from "@/types/prism-selection";
import type { PrismRendererSelection } from "@/types/prism-semantic-viewer";

/**
 * The theme bridge sits on this wrapper, not on the viewer element.
 *
 * The viewer's own `:host` rule defines `--primary`, `--foreground`,
 * `--muted`, `--border` and `--primary-foreground` in terms of the
 * `--prism-*` values it is handed. Declaring the bridge on the host
 * itself therefore made each of those read its own output --
 * `--prism-primary: hsl(var(--primary))` resolving against a
 * `--primary` that is `var(--prism-primary, ...)`. CSS treats a custom
 * property cycle as invalid at computed-value time, so both sides came
 * out empty and every rule spending them was dropped: the stackup's
 * dimension lines lost their stroke on hover instead of picking up the
 * accent, and layer names rendered against no colour at all. Only
 * `--muted-foreground`, `--background`, `--card`, `--secondary` and
 * `--accent` escaped, because the viewer does not define those names.
 *
 * One element out, the same `var()` lookups resolve against the app's
 * own tokens, and the results inherit into the shadow tree.
 */
export const SEMANTIC_VIEWER_THEME = {
    "--prism-shell": "hsl(var(--background))",
    "--prism-panel": "hsl(var(--card))",
    "--prism-panel-raised": "hsl(var(--muted))",
    "--prism-control": "hsl(var(--secondary))",
    "--prism-control-hover": "hsl(var(--accent))",
    "--prism-foreground": "hsl(var(--foreground))",
    "--prism-muted": "hsl(var(--muted-foreground))",
    "--prism-border": "hsl(var(--border))",
    "--prism-primary": "hsl(var(--primary))",
    "--prism-primary-foreground": "hsl(var(--primary-foreground))",
};

/** The selection as `<prism-semantic-viewer>` takes it. */
export const selectionForRenderer = (selection: PrismSelection | null): PrismRendererSelection | null => {
    if (!selection) return null;
    if (selection.kind === "component") {
        return { reference: selection.reference };
    }
    if (selection.kind === "terminal") {
        return { reference: selection.reference, pin: selection.pin };
    }
    return {
        netName: selection.netName,
        netUid: selection.netUid,
        netCode: selection.netCode,
    };
};
