import { useSyncExternalStore } from "react";

/** What the user picked. `system` follows the browser or the operating system. */
export type ThemeChoice = "dark" | "light" | "system";

export const DEFAULT_THEME: ThemeChoice = "dark";

/** Also read by the script in index.html, which sets the theme before the first paint. */
export const THEME_KEY = "prism:theme:v1";

const listeners = new Set<() => void>();
// Used when the browser blocks storage: the choice then lasts as long as the page.
let unsaved: ThemeChoice | null = null;

export function themeChoice(): ThemeChoice {
    if (unsaved) return unsaved;
    try {
        const stored = window.localStorage.getItem(THEME_KEY);
        return stored === "light" || stored === "system" || stored === "dark" ? stored : DEFAULT_THEME;
    } catch {
        return DEFAULT_THEME;
    }
}

function applyTheme(): void {
    const choice = themeChoice();
    const dark = choice === "system" ? !window.matchMedia("(prefers-color-scheme: light)").matches : choice === "dark";
    document.documentElement.classList.toggle("dark", dark);
    listeners.forEach((listener) => listener());
}

export function setThemeChoice(choice: ThemeChoice): void {
    try {
        window.localStorage.setItem(THEME_KEY, choice);
        unsaved = null;
    } catch {
        unsaved = choice;
    }
    applyTheme();
}

/** Applies the theme and keeps it in step with the system and with the other tabs. */
export function startTheme(): () => void {
    const system = window.matchMedia("(prefers-color-scheme: light)");
    // A null key is storage being cleared.
    const onStorage = (event: StorageEvent) => { if (event.key === THEME_KEY || event.key === null) applyTheme(); };
    system.addEventListener("change", applyTheme);
    window.addEventListener("storage", onStorage);
    applyTheme();
    return () => {
        system.removeEventListener("change", applyTheme);
        window.removeEventListener("storage", onStorage);
    };
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function useThemeChoice(): ThemeChoice {
    return useSyncExternalStore(subscribe, themeChoice);
}
