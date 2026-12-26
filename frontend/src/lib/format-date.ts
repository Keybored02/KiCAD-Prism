/** Dates and times as the interface shows them: `1 Mar 2026, 10:00`, in the reader's time zone. */

type When = string | Date | null | undefined;

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const TIME_SECONDS = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** Nothing for no value, and the text itself when it is not a date, so a bad value stays visible. */
function show(value: When, text: (date: Date) => string): string {
    if (!value) return "";
    // A day without a time is that day everywhere, not midnight in UTC.
    const date = typeof value === "string" && DAY_ONLY.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : text(date);
}

const startOfDay = (date: Date) => new Date(date).setHours(0, 0, 0, 0);

/** `1 Mar 2026` */
export function formatDate(value: When): string {
    return show(value, (date) => DATE.format(date));
}

/** `1 Mar 2026, 10:00` */
export function formatDateTime(value: When): string {
    if (typeof value === "string" && DAY_ONLY.test(value)) return formatDate(value);
    return show(value, (date) => `${DATE.format(date)}, ${TIME.format(date)}`);
}

/** `1 Mar 2026, 10:00:05`, for logs, where the order within a minute matters. */
export function formatTimestamp(value: When): string {
    return show(value, (date) => `${DATE.format(date)}, ${TIME_SECONDS.format(date)}`);
}

/** For a narrow column: `10:00` today, `1 Mar, 10:00` this year, `1 Mar 2025` before that. */
export function formatRecent(value: When, now: Date = new Date()): string {
    return show(value, (date) => {
        if (startOfDay(date) === startOfDay(now)) return TIME.format(date);
        return date.getFullYear() === now.getFullYear() ? `${DAY.format(date)}, ${TIME.format(date)}` : DATE.format(date);
    });
}

const ago = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"} ago`;

/** `Today`, `Yesterday`, `3 days ago`, then the date after a year. Put `formatDateTime` in the `title`. */
export function formatAge(value: When, now: Date = new Date()): string {
    return show(value, (date) => {
        // Rounded, because a day is 23 or 25 hours long when the clocks change.
        const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY_MS);
        if (days < 0 || days >= 365) return DATE.format(date);
        if (days === 0) return "Today";
        if (days === 1) return "Yesterday";
        if (days < 7) return ago(days, "day");
        if (days < 30) return ago(Math.floor(days / 7), "week");
        return ago(Math.floor(days / 30), "month");
    });
}
