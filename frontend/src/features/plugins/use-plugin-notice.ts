import { useServerState } from "@/lib/server-state";

import { listPlugins, PLUGINS_KEY } from "./api";
import { noticeOf } from "./status";

/** The plugin updates an administrator has to look at, in words. Empty for the others. */
export function usePluginNotice(isAdmin: boolean): string {
    const { data } = useServerState(isAdmin ? PLUGINS_KEY : null, listPlugins);
    return noticeOf(data ?? []);
}
