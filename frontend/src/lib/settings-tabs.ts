/**
 * Settings pages addressable as ``?settings=<tab>``. Kept apart from the
 * lazily loaded dialog so hosts can read a deep link without loading it.
 */
export type SettingsTab = "accounts" | "appearance" | "password" | "tokens" | "mcp-clients" | "mcp" | "webhooks" | "git" | "access" | "code-hosts" | "kicad-libraries" | "kicad-plugin" | "plugins" | "storage" | "bom-presets";

const SETTINGS_TABS: readonly SettingsTab[] = ["accounts", "appearance", "password", "tokens", "mcp-clients", "mcp", "webhooks", "git", "access", "code-hosts", "kicad-libraries", "kicad-plugin", "plugins", "storage", "bom-presets"];

export function settingsTabFromParam(value: string | null): SettingsTab | null {
    return value && (SETTINGS_TABS as readonly string[]).includes(value) ? (value as SettingsTab) : null;
}

/** Workspace URL that opens Settings on ``tab``. */
export function settingsHref(tab: SettingsTab): string {
    return `/?settings=${tab}`;
}
