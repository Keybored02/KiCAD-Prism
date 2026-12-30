import { describe, expect, it } from "vitest";

import { formatAge, formatDate, formatDateTime, formatRecent, formatTimestamp } from "./format-date";

// Local times, so the tests pass in any time zone.
const at = (year: number, month: number, day: number, hour = 0, minute = 0, second = 0) =>
    new Date(year, month - 1, day, hour, minute, second);
const NOW = at(2026, 3, 10, 9, 0);

describe("dates", () => {
    it("writes the month as a word, so day and month cannot be swapped", () => {
        expect(formatDate(at(2026, 3, 1, 10))).toBe("1 Mar 2026");
        expect(formatDateTime(at(2026, 3, 1, 10))).toBe("1 Mar 2026, 10:00");
        expect(formatTimestamp(at(2026, 3, 1, 22, 5, 7))).toBe("1 Mar 2026, 22:05:07");
    });

    it("keeps a day without a time on that day, and invents no time for it", () => {
        expect(formatDate("2026-03-01")).toBe("1 Mar 2026");
        expect(formatDateTime("2026-03-01")).toBe("1 Mar 2026");
    });

    it("shows nothing for no value, and the text itself when it is not a date", () => {
        for (const format of [formatDate, formatDateTime, formatTimestamp, formatRecent, formatAge]) {
            expect(format(null)).toBe("");
            expect(format("soon")).toBe("soon");
        }
    });

    it("shortens a recent time, and never drops the year of an old one", () => {
        expect(formatRecent(at(2026, 3, 10, 8, 5), NOW)).toBe("08:05");
        expect(formatRecent(at(2026, 3, 9, 8, 5), NOW)).toBe("9 Mar, 08:05");
        expect(formatRecent(at(2025, 3, 10, 8, 5), NOW)).toBe("10 Mar 2025");
    });
});

describe("age", () => {
    it("counts calendar days, so last night is yesterday", () => {
        expect(formatAge(at(2026, 3, 10, 0, 1), NOW)).toBe("Today");
        expect(formatAge(at(2026, 3, 9, 23, 0), NOW)).toBe("Yesterday");
    });

    it("uses the singular for one", () => {
        expect(formatAge(at(2026, 3, 8), NOW)).toBe("2 days ago");
        expect(formatAge(at(2026, 3, 3), NOW)).toBe("1 week ago");
        expect(formatAge(at(2026, 2, 20), NOW)).toBe("2 weeks ago");
        expect(formatAge(at(2026, 2, 5), NOW)).toBe("1 month ago");
    });

    it("gives the date after a year, and for a date ahead of the clock", () => {
        expect(formatAge(at(2025, 1, 5), NOW)).toBe("5 Jan 2025");
        expect(formatAge(at(2026, 3, 12), NOW)).toBe("12 Mar 2026");
    });
});
