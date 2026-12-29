import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { LibraryPager } from "./library-pager";

const button = (name: string) => screen.queryByRole("button", { name });

describe("LibraryPager", () => {
  it("shows the range and the last page of a counted list", () => {
    const onPage = vi.fn();
    render(<LibraryPager label="Pages" page={2} pages={4} first={51} last={100} total={180} onPage={onPage} />);
    expect(screen.getByText("51–100 of 180")).toBeInTheDocument();
    expect(screen.getByText("2 / 4")).toBeInTheDocument();
    fireEvent.click(button("Last page")!);
    expect(onPage).toHaveBeenCalledWith(4);
  });

  it("steps through a list the server does not count", () => {
    const onPage = vi.fn();
    const pager = (page: number, hasMore: boolean) =>
      <LibraryPager label="Pages" page={page} first={page * 50 - 49} last={page * 50} hasMore={hasMore} onPage={onPage} />;
    const { rerender } = render(pager(1, true));
    expect(screen.getByText("1–50")).toBeInTheDocument();
    expect(button("Last page")).toBeNull();
    expect(button("Previous page")).toBeDisabled();
    fireEvent.click(button("Next page")!);
    expect(onPage).toHaveBeenLastCalledWith(2);

    rerender(pager(2, false));
    expect(button("Next page")).toBeDisabled();
    fireEvent.click(button("Previous page")!);
    expect(onPage).toHaveBeenLastCalledWith(1);
  });
});
