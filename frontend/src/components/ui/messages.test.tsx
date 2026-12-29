import { fireEvent, render, screen } from "@testing-library/react";
import { Inbox } from "lucide-react";
import { describe, expect, it, vi } from "vitest";

import { AlertStrip } from "./alert";
import { EmptyState } from "./empty-state";
import { LoadError } from "./load-error";
import { LoadingState } from "./loading-state";

describe("shared messages", () => {
  it("retries a failed load, and shows no button without a retry", () => {
    const retry = vi.fn();
    const { rerender } = render(<LoadError error="No answer" onRetry={retry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("No answer");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledOnce();
    rerender(<LoadError error="No answer" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("announces a strip, names a spinner and offers the next step of an empty list", () => {
    render(<>
      <AlertStrip variant="warning">Old revision</AlertStrip>
      <LoadingState label="Loading parts" />
      <EmptyState icon={Inbox} title="No parts yet"><button type="button">Add part</button></EmptyState>
    </>);
    expect(screen.getByRole("alert")).toHaveTextContent("Old revision");
    expect(screen.getByRole("status", { name: "Loading parts" })).toBeInTheDocument();
    expect(screen.getByText("No parts yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add part" })).toBeInTheDocument();
  });
});
