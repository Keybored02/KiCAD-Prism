import { fetchChecked, fetchJson } from "@/lib/api";

import type { AvailablePlugin, InstalledVersion, Plugin, PluginDetails, PluginRelease, PluginRepository, PluginSource } from "./types";

const PLUGINS = "/api/settings/plugins";
const REPOSITORIES = "/api/settings/plugin-repositories";

export const PLUGINS_KEY = ["settings", "plugins"] as const;
export const REPOSITORIES_KEY = ["settings", "plugin-repositories"] as const;

const at = (plugin: Pick<Plugin, "id">, action = "") => `${PLUGINS}/${encodeURIComponent(plugin.id)}${action}`;
const json = (method: string, body: unknown, headers?: Record<string, string>): RequestInit => ({
    method, body: JSON.stringify(body), headers,
});

export const listPlugins = (signal?: AbortSignal) => fetchJson<Plugin[]>(PLUGINS, { signal }, "Could not load the plugins");

/** Look for newer versions now. Prism does it once a day. */
export const checkPlugins = () => fetchJson<Plugin[]>(`${PLUGINS}/check`, { method: "POST" }, "Could not look for updates");

export const readPlugin = (plugin: Pick<Plugin, "id">, signal?: AbortSignal) =>
    fetchJson<PluginDetails>(at(plugin), { signal }, "Could not load the plugin");

export const listReleases = (plugin: Pick<Plugin, "id">, signal?: AbortSignal) =>
    fetchJson<PluginRelease[]>(at(plugin, "/releases"), { signal }, "Could not load the versions");

export const addPlugin = (source: Exclude<PluginSource, { kind: "upload" }>, version = "") =>
    fetchJson<Plugin>(PLUGINS, json("POST", { source, version }), "Could not install the plugin");

export function uploadPlugin(file: File): Promise<Plugin> {
    const body = new FormData();
    body.append("file", file);
    return fetchJson<Plugin>(`${PLUGINS}/upload`, { method: "POST", body }, "Could not install the plugin");
}

/** Another version, or with none the newest. ``extras`` changes the packages installed with it. */
export const installVersion = (plugin: Plugin, version = "", extras?: string[]) =>
    fetchJson<Plugin>(at(plugin, "/install"), json("POST", { version, extras }), "Could not install that version");

export const applyVersion = (plugin: Plugin, { digest }: Pick<InstalledVersion, "digest">) =>
    fetchJson<Plugin>(at(plugin, `/versions/${digest}/use`), { method: "POST", headers: { "If-Match": plugin.etag } }, "Could not use that version");

export const updatePlugin = (plugin: Plugin, changes: Partial<Pick<Plugin, "enabled" | "pinned" | "starts">>) =>
    fetchJson<Plugin>(at(plugin), json("PATCH", changes, { "If-Match": plugin.etag }), "Could not change the plugin");

export const removePlugin = (plugin: Plugin) =>
    fetchChecked(at(plugin), { method: "DELETE", headers: { "If-Match": plugin.etag } }, "Could not remove the plugin");

export const listRepositories = (signal?: AbortSignal) =>
    fetchJson<PluginRepository[]>(REPOSITORIES, { signal }, "Could not load the repositories");

export const searchPlugins = (search: string, repository: string, signal?: AbortSignal) =>
    fetchJson<AvailablePlugin[]>(
        `${REPOSITORIES}/plugins?${new URLSearchParams({ search, ...(repository && { repository }) })}`, { signal }, "Could not load the plugins",
    );

export const addRepository = (url: string) => fetchJson<PluginRepository>(REPOSITORIES, json("POST", { url }), "Could not add the repository");

export const refreshRepository = ({ id }: PluginRepository) =>
    fetchJson<PluginRepository>(`${REPOSITORIES}/${id}/refresh`, { method: "POST" }, "Could not read the repository");

export const removeRepository = ({ id }: PluginRepository) =>
    fetchChecked(`${REPOSITORIES}/${id}`, { method: "DELETE" }, "Could not remove the repository");
