import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { Dialog, DialogContent, DialogTitle } from "./dialog";

const open = (size?: "viewer" | "reading") => {
    const { unmount } = render(
        <Dialog open><DialogContent size={size} aria-describedby={undefined}><DialogTitle>File</DialogTitle></DialogContent></Dialog>,
    );
    const classes = [...screen.getByRole("dialog").classList];
    unmount();
    return classes;
};

it("places a file by its edges, so no transform blurs a canvas, and without a fixed width", () => {
    expect(open()).toEqual(expect.arrayContaining(["left-[50%]", "translate-x-[-50%]", "max-w-lg"]));
    for (const size of ["viewer", "reading"] as const) {
        const classes = open(size);
        for (const centred of ["left-[50%]", "top-[50%]", "translate-x-[-50%]", "translate-y-[-50%]", "w-full", "max-w-lg", "grid"]) {
            expect(classes).not.toContain(centred);
        }
    }
});
