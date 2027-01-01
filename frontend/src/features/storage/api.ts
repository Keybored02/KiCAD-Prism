import { fetchJson } from "@/lib/api";

export interface Amount {
    count: number;
    bytes: number;
}

export interface OldFiles {
    builds: Amount;
    plugins: Amount;
    files: Amount;
}

export interface Storage {
    used: OldFiles & { runs: Amount };
    /** Null when nothing is deleted. */
    delete_after_days: number | null;
}

const STORAGE = "/api/settings/storage";
export const STORAGE_KEY = ["settings", "storage"] as const;

export const readStorage = (signal?: AbortSignal) => fetchJson<Storage>(STORAGE, { signal }, "Could not load the storage");

/** What is deleted if files are kept for `days`. */
export const readOldFiles = (days: number, signal?: AbortSignal) =>
    fetchJson<OldFiles>(`${STORAGE}/old?days=${days}`, { signal }, "Could not check for old files");

export const deleteAfter = (days: number | null) =>
    fetchJson<Storage>(STORAGE, { method: "PUT", body: JSON.stringify({ delete_after_days: days }) }, "Could not save the setting");
