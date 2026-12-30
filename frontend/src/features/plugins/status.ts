import { isTerminalJobStatus } from "@/lib/jobs";

import type { AvailablePlugin, Plugin, PluginRepository } from "./types";

export const isInstalling = ({ job }: Plugin) => job !== null && !isTerminalJobStatus(job.status);

export function sourceText({ source }: Plugin, repositories: readonly PluginRepository[] = []): string {
    if (source.kind === "pypi") return `PyPI, ${source.package}`;
    if (source.kind === "github") return `GitHub, ${source.repository}`;
    if (source.kind === "upload") return `File, ${source.file}`;
    return repositories.find((one) => one.url === source.repository)?.name ?? source.repository;
}

export function compareVersions(a: string, b: string): number {
    return a.localeCompare(b, "en", { numeric: true });
}

/** The newer version its repository has, or nothing. A pinned plugin stays where it is. */
export function updateFor(plugin: Plugin, available: readonly AvailablePlugin[] | undefined): string {
    const { source } = plugin;
    if (source.kind !== "repository" || plugin.pinned || !plugin.version) return "";
    const found = available?.find((one) => one.repository_url === source.repository && one.identifier === source.identifier);
    return found && !found.problem && compareVersions(found.version, plugin.version) > 0 ? found.version : "";
}
