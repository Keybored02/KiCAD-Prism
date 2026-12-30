import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { useCachedFetch } from "./use-cached-fetch";

const api = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock("@/lib/api", () => api);

const read = (url: string | null, active = true) =>
    renderHook((props: { url: string | null; active: boolean }) => useCachedFetch<string>(props.url, "Failed", props.active), {
        initialProps: { url, active },
    });

beforeEach(() => {
    api.fetchJson.mockReset();
    api.fetchJson.mockImplementation(async (url: string) => `read ${url}`);
});

it("keeps the last answer while another loads, and does not read the first again", async () => {
    const { result, rerender } = read("/a");
    await waitFor(() => expect(result.current.data).toBe("read /a"));
    rerender({ url: "/b", active: true });
    expect(result.current).toMatchObject({ data: "read /a", url: "/a", busy: true });
    await waitFor(() => expect(result.current.data).toBe("read /b"));
    rerender({ url: "/a", active: true });
    expect(result.current).toMatchObject({ data: "read /a", url: "/a", busy: false });
    expect(api.fetchJson).toHaveBeenCalledTimes(2);
});

it("reads an address that failed again the next time", async () => {
    api.fetchJson.mockRejectedValueOnce(new Error("No answer"));
    const { result, rerender } = read("/a");
    await waitFor(() => expect(result.current.error).toBe("No answer"));
    rerender({ url: null, active: true });
    rerender({ url: "/a", active: true });
    await waitFor(() => expect(result.current).toMatchObject({ data: "read /a", busy: false }));
});

it("reads nothing while the page is hidden, and keeps what it showed", async () => {
    const { result, rerender } = read("/a");
    await waitFor(() => expect(result.current.data).toBe("read /a"));
    rerender({ url: "/b", active: false });
    expect(result.current.data).toBe("read /a");
    expect(api.fetchJson).toHaveBeenCalledTimes(1);
    rerender({ url: "/b", active: true });
    await waitFor(() => expect(result.current.data).toBe("read /b"));
});

it("reads the same address again when asked to", async () => {
    api.fetchJson.mockRejectedValueOnce(new Error("No answer"));
    const { result } = read("/a");
    await waitFor(() => expect(result.current.error).toBe("No answer"));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current).toMatchObject({ data: "read /a", busy: false }));
    expect(result.current.error).toBeUndefined();
});
