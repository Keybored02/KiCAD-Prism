// @vitest-environment node
import { RuleTester } from "eslint";
import { describe, it } from "vitest";

import uiStyle from "./eslint-ui-style.js";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
});

/** `invalid` pairs each piece of code with how many problems it has. */
function check(rule, valid, invalid) {
    tester.run(rule, uiStyle.rules[rule], {
        valid,
        invalid: invalid.map(([code, errors]) => ({ code, errors })),
    });
}

check(
    "theme-colours",
    [
        'const a = "text-warning bg-warning/10 border-destructive/40 text-muted-foreground";',
        // The ground of a board, and the backdrop of a dialog.
        'const a = "bg-black bg-black/80 bg-white";',
        'const a = "bg-[url(/grid.svg)] w-[320px]";',
        // Not a class: a branch, a file, a sentence.
        'const a = "release/v-red-500x";',
    ],
    [
        ['const a = "text-red-500";', 1],
        ['const a = "hover:bg-amber-500/20 border-l-blue-400";', 2],
        ["const a = `rounded ${b} bg-[#0b0f14]`;", 1],
        ['<p className="text-white bg-[hsl(222,60%,5%)]" />', 2],
    ],
);

check(
    "no-faded-text",
    ['const a = "text-muted-foreground bg-muted/40 text-sm/6";', 'const a = "text/plain";', 'const a = "src/text-size/2.ts";'],
    [
        ['const a = "text-muted-foreground/60";', 1],
        ['const a = "group-hover:text-primary/80";', 1],
    ],
);

check(
    "scale",
    ['const a = "text-[10px] text-xs w-[320px] gap-2 rounded-[2px] min-w-[12rem]";'],
    [
        ['const a = "text-[11px] md:text-[0.8rem]";', 2],
        ['const a = "px-[3px] -mt-[5px] gap-x-[7px]";', 3],
    ],
);

check(
    "layers",
    ['const a = "z-10 z-30 z-modal max-lg:z-20 -z-10";'],
    [['const a = "z-50 max-lg:z-[999]";', 2]],
);

check(
    "ellipsis",
    ['const a = "Saving…";', 'const a = "main...feature";', 'const a = [...b];', 'const a = "../..";'],
    [
        ['const a = "Saving...";', 1],
        ["<p>Loading...</p>", 1],
        ["<p>\n  Loading...\n</p>", 1],
    ],
);

check(
    "shared-controls",
    [
        "<Select />",
        '<input type="text" />',
        "<table />",
        // Opened by a button, so the browser's own field never shows.
        '<input type="file" className="hidden" />',
        '<input type="file" className="peer sr-only" />',
        '<input type="file" hidden />',
    ],
    [
        ["<select />", 1],
        ["<progress />", 1],
        ['<input type="checkbox" className="hidden" />', 1],
        ['<input type="file" className="text-xs" />', 1],
    ],
);
