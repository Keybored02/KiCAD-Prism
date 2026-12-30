import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Colour = [number, number, number];

const css = readFileSync("src/index.css", "utf8");

/** The `--name: H S% L%` tokens of one block of index.css, as sRGB from 0 to 1. */
function tokens(selector: string): Record<string, Colour> {
    const start = css.indexOf(`\n${selector} {`);
    const block = css.slice(start, css.indexOf("\n}", start));
    return Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*([\d.]+) ([\d.]+)% ([\d.]+)%/g)].map(([, name, h, s, l]) => {
        const lightness = Number(l) / 100;
        const spread = (Number(s) / 100) * Math.min(lightness, 1 - lightness);
        const channel = (n: number) => {
            const k = (n + Number(h) / 30) % 12;
            return lightness - spread * Math.max(-1, Math.min(k - 3, 9 - k, 1));
        };
        return [name, [channel(0), channel(8), channel(4)] as Colour];
    }));
}

const luminance = (colour: Colour) => {
    const [r, g, b] = colour.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast, from 1 to 21. */
function contrast(a: Colour, b: Colour): number {
    const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (light + 0.05) / (dark + 0.05);
}

const light = tokens(":root");
const dark = tokens(".dark");

it("gives every colour a light and a dark value", () => {
    expect(Object.keys(light).length).toBeGreaterThan(20);
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
});

describe.each([["light", light], ["dark", dark]] as const)("%s", (_, theme) => {
    it.each(["foreground", "muted-foreground", "primary", "success", "warning", "destructive"])("%s can be read on the page and on a card", (name) => {
        expect(contrast(theme[name], theme.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(theme[name], theme.card)).toBeGreaterThanOrEqual(4.5);
    });

    it.each(["primary", "success", "warning"])("text can be read on a %s fill", (name) => {
        expect(contrast(theme[`${name}-foreground`], theme[name])).toBeGreaterThanOrEqual(4.5);
    });
});
