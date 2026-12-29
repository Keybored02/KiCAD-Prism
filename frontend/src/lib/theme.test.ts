// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { setThemeChoice, startTheme, themeChoice, THEME_KEY } from "./theme";

const isDark = () => document.documentElement.classList.contains("dark");
let systemIsLight = false;
let onSystemChange: () => void = () => undefined;
let stop: () => void = () => undefined;

beforeEach(() => {
    localStorage.clear();
    systemIsLight = false;
    vi.stubGlobal("matchMedia", () => ({
        get matches() { return systemIsLight; },
        addEventListener: (_: string, listener: () => void) => { onSystemChange = listener; },
        removeEventListener: () => { onSystemChange = () => undefined; },
    }));
});

afterEach(() => {
    stop();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.documentElement.classList.remove("dark");
});

it("is dark until the user picks a theme, whatever the system uses", () => {
    systemIsLight = true;
    stop = startTheme();
    expect(themeChoice()).toBe("dark");
    expect(isDark()).toBe(true);
});

it("remembers the choice and applies it at once", () => {
    stop = startTheme();
    setThemeChoice("light");
    expect(isDark()).toBe(false);
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
    setThemeChoice("dark");
    expect(isDark()).toBe(true);
});

it("follows the system only when asked to", () => {
    stop = startTheme();
    setThemeChoice("system");
    expect(isDark()).toBe(true);
    systemIsLight = true;
    onSystemChange();
    expect(isDark()).toBe(false);
    setThemeChoice("dark");
    onSystemChange();
    expect(isDark()).toBe(true);
});

it("follows a change made in another tab", () => {
    stop = startTheme();
    localStorage.setItem(THEME_KEY, "light");
    window.dispatchEvent(new StorageEvent("storage", { key: THEME_KEY }));
    expect(isDark()).toBe(false);
});

it("ignores a stored value it does not know", () => {
    localStorage.setItem(THEME_KEY, "blue");
    stop = startTheme();
    expect(isDark()).toBe(true);
});

it("still changes the theme when the browser blocks storage", () => {
    stop = startTheme();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    setThemeChoice("light");
    expect(themeChoice()).toBe("light");
    expect(isDark()).toBe(false);
    vi.restoreAllMocks();
    setThemeChoice("dark");
});

it("uses the same key as the script that runs before the first paint", () => {
    const html = readFileSync("index.html", "utf8");
    expect(html).toContain(`localStorage.getItem("${THEME_KEY}")`);
    expect(html).toContain('<html lang="en" class="dark">');
});
