import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ViewSwitch, ViewSwitchItem } from "./view-switch";

function Example({ onPick }: { onPick?: (value: string) => void }) {
    const [view, setView] = useState("list");
    return (
        <ViewSwitch label="Layout">
            {["list", "grid", "map", "chart"].map((item) => (
                <ViewSwitchItem key={item} active={view === item} disabled={item === "map"} onClick={() => { setView(item); onPick?.(item); }}>
                    {item}
                </ViewSwitchItem>
            ))}
        </ViewSwitch>
    );
}

const option = (name: string) => screen.getByRole("button", { name });

describe("ViewSwitch", () => {
    const onWindowKey = vi.fn();
    afterEach(() => {
        window.removeEventListener("keydown", onWindowKey);
        onWindowKey.mockClear();
    });

    it("names the group and presses only the active option", () => {
        render(<Example />);
        expect(screen.getByRole("group", { name: "Layout" })).toBeInTheDocument();
        fireEvent.click(option("grid"));
        expect(option("grid")).toHaveAttribute("aria-pressed", "true");
        expect(option("list")).toHaveAttribute("aria-pressed", "false");
    });

    it("marks a filter, and only a filter, for the accent colour", () => {
        render(
            <>
                <ViewSwitch label="View"><ViewSwitchItem active>List</ViewSwitchItem></ViewSwitch>
                <ViewSwitch accent label="Rows"><ViewSwitchItem active>All</ViewSwitchItem></ViewSwitch>
            </>,
        );
        expect(screen.getByRole("group", { name: "View" })).not.toHaveAttribute("data-accent");
        expect(screen.getByRole("group", { name: "Rows" })).toHaveAttribute("data-accent");
    });

    it("moves the focus with the arrows, past a disabled option and around the ends, without picking", () => {
        const onPick = vi.fn();
        render(<Example onPick={onPick} />);
        option("grid").focus();
        fireEvent.keyDown(option("grid"), { key: "ArrowRight" });
        expect(option("chart")).toHaveFocus();
        fireEvent.keyDown(option("chart"), { key: "ArrowRight" });
        expect(option("list")).toHaveFocus();
        fireEvent.keyDown(option("list"), { key: "End" });
        expect(option("chart")).toHaveFocus();
        fireEvent.keyDown(option("chart"), { key: "Home" });
        expect(option("list")).toHaveFocus();
        expect(onPick).not.toHaveBeenCalled();
    });

    it("keeps the arrows from the viewers' window shortcuts, and lets every other key through", () => {
        window.addEventListener("keydown", onWindowKey);
        render(<Example />);
        option("list").focus();
        fireEvent.keyDown(option("list"), { key: "ArrowRight" });
        expect(onWindowKey).not.toHaveBeenCalled();
        fireEvent.keyDown(option("grid"), { key: "2" });
        expect(onWindowKey).toHaveBeenCalledTimes(1);
    });
});
