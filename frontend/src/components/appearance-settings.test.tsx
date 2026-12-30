import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { AppearanceSettings } from "./appearance-settings";

afterEach(() => {
    cleanup();
    localStorage.clear();
    document.documentElement.classList.remove("dark");
});

it("offers dark, light and system, with dark on", () => {
    render(<AppearanceSettings />);
    expect(screen.getAllByRole("button").map((button) => [button.textContent, button.getAttribute("aria-pressed")]))
        .toEqual([["Dark", "true"], ["Light", "false"], ["System", "false"]]);
});

it("changes the theme at once", () => {
    render(<AppearanceSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Light" }));
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(screen.getByRole("button", { name: "Light" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
});
