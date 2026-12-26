import { expect, it } from "vitest";

import { formatBytes } from "./file-utils";

it("writes a size in the largest unit that keeps it short", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(12_300)).toBe("12 KB");
    expect(formatBytes(1_500_000)).toBe("1.4 MB");
    expect(formatBytes(3 * 1024 ** 3)).toBe("3.0 GB");
});

it("moves up a unit instead of showing 1024 of the smaller one", () => {
    expect(formatBytes(1024 ** 2 - 1)).toBe("1.0 MB");
    expect(formatBytes(1024 ** 3 - 1)).toBe("1.0 GB");
});

it("shows nothing for an unknown size", () => {
    expect(formatBytes(null)).toBe("");
    expect(formatBytes(undefined)).toBe("");
});
