import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isCardClick } from "./card-click";

function card() {
    const open = vi.fn();
    render(
        <div onClick={(event) => isCardClick(event) && open()}>
            <p>Text</p>
            <button type="button"><span>Resolve</span></button>
            <a href="#there">Link</a>
            <textarea aria-label="Reply" />
        </div>,
    );
    return open;
}

afterEach(() => vi.restoreAllMocks());

describe("isCardClick", () => {
    it("opens a card from its text, not from the controls in it", () => {
        const open = card();
        fireEvent.click(screen.getByText("Resolve"));
        fireEvent.click(screen.getByText("Link"));
        fireEvent.click(screen.getByLabelText("Reply"));
        expect(open).not.toHaveBeenCalled();
        fireEvent.click(screen.getByText("Text"));
        expect(open).toHaveBeenCalledTimes(1);
    });

    it("leaves a text selection alone", () => {
        const open = card();
        vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "Text" } as Selection);
        fireEvent.click(screen.getByText("Text"));
        expect(open).not.toHaveBeenCalled();
    });
});
