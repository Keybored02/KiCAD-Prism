import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ProgressBar } from "./progress-bar";

describe("ProgressBar", () => {
  it("says how far the job is and stays within 0 and 100", () => {
    const { rerender } = render(<ProgressBar label="Import" value={42.4} />);
    const bar = screen.getByRole("progressbar", { name: "Import" });
    expect(bar).toHaveAttribute("aria-valuenow", "42");
    rerender(<ProgressBar label="Import" value={130} />);
    expect(bar).toHaveAttribute("aria-valuenow", "100");
    rerender(<ProgressBar label="Import" value={0 / 0} />);
    expect(bar).toHaveAttribute("aria-valuenow", "0");
  });
});
