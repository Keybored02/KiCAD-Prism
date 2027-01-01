/** Typed client for `/api/supply/bom/checks`: checks of BOM files that were saved. */

import { fetchJson } from "@/lib/api";
import type { Items, NewBomCheck, SavedBomCheck, SavedBomCheckDetail } from "@/types/supply.generated";
import { changesSupply } from "./supply-writes";

const BASE = "/api/supply/bom/checks";
const one = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

export function listBomChecks(signal?: AbortSignal): Promise<SavedBomCheck[]> {
  return fetchJson<Items<SavedBomCheck>>(BASE, { signal }, "Could not load the saved checks").then((list) => list.items);
}

/** A saved check with the figures of one of its readings; without one, the last. */
export function getBomCheck(id: string, reading: string | null, signal?: AbortSignal): Promise<SavedBomCheckDetail> {
  return fetchJson(`${one(id)}${reading ? `?reading=${encodeURIComponent(reading)}` : ""}`, { signal }, "Could not open the saved check");
}

/** Where a reading of a saved check downloads from; without one, the last. */
export const bomCheckExportUrl = (id: string, reading: string | null, format: "xlsx" | "csv") =>
  `${one(id)}/export?format=${format}${reading ? `&reading=${encodeURIComponent(reading)}` : ""}`;

function saveBomCheckRequest(check: NewBomCheck): Promise<SavedBomCheckDetail> {
  return fetchJson(BASE, { method: "POST", body: JSON.stringify(check) }, "Could not save the check");
}

function checkBomAgainRequest(id: string): Promise<SavedBomCheckDetail> {
  return fetchJson(`${one(id)}/again`, { method: "POST" }, "Could not check again");
}

async function deleteBomCheckRequest(id: string): Promise<void> {
  await fetchJson(one(id), { method: "DELETE" }, "Could not delete the check");
}

export const saveBomCheck = changesSupply(saveBomCheckRequest);
export const checkBomAgain = changesSupply(checkBomAgainRequest);
export const deleteBomCheck = changesSupply(deleteBomCheckRequest);
