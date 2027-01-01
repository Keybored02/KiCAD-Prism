import { fetchApi, readApiError } from "@/lib/api";
import { useServerState } from "@/lib/server-state";
import { decodeText } from "@/lib/text-file";

const MAX_BYTES = 20 * 1024 * 1024;

/** The text of a file to show, or why it cannot be shown. */
export function useFileText(url: string) {
    return useServerState(["text-file", url], async (signal) => {
        const response = await fetchApi(url, { signal });
        if (!response.ok) throw new Error(await readApiError(response, "Failed to open the file"));
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength > MAX_BYTES) throw new Error("This file is too large to show. Download it to open it.");
        const decoded = decodeText(new Uint8Array(bytes));
        if (decoded === null) throw new Error("This file is not text. Download it to open it.");
        return decoded;
    }, { retainMs: 0 });
}
