import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { OptionSelect } from "./option-select";

const OPTIONS = [{ value: "", label: "Default" }, { value: "eu", label: "Europe" }, { value: "us", label: "America" }];

describe("OptionSelect", () => {
  it("shows the option with the empty value and gives the empty value back", () => {
    const onChange = vi.fn();
    const { rerender } = render(<OptionSelect label="Store" value="" options={OPTIONS} onChange={onChange} />);
    const field = screen.getByRole("combobox", { name: "Store" });
    expect(field).toHaveTextContent("Default");

    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("option", { name: "Europe" }), { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith("eu");

    rerender(<OptionSelect label="Store" value="eu" options={OPTIONS} onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("option", { name: "Default" }), { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith("");
  });

  it("does not report a choice when code changes the value inside a form", () => {
    const onChange = vi.fn();
    const field = (value: string) => <form><OptionSelect label="Store" value={value} options={OPTIONS} onChange={onChange} /></form>;
    const { rerender } = render(field("eu"));
    rerender(field("us"));
    rerender(field("gone"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows the placeholder when the value matches no option", () => {
    render(<OptionSelect label="Store" value="gone" options={OPTIONS} onChange={() => undefined} placeholder="Choose a store" />);
    expect(screen.getByRole("combobox")).toHaveTextContent("Choose a store");
  });
});
