import { isTerminalJobStatus } from "@/lib/jobs";

import type { Plugin, PluginRepository } from "./types";

export const isInstalling = ({ job }: Plugin) => job !== null && !isTerminalJobStatus(job.status);

export function sourceText({ source }: Plugin, repositories: readonly PluginRepository[] = []): string {
    if (source.kind === "pypi") return `PyPI, ${source.package}`;
    if (source.kind === "github") return `GitHub, ${source.repository}`;
    if (source.kind === "upload") return `File, ${source.file}`;
    return repositories.find((one) => one.url === source.repository)?.name ?? source.repository;
}

/** The packages in a text such as "PcbDraw, setuptools<81". */
export const extrasOf = (text: string) => text.split(",").map((one) => one.trim()).filter(Boolean);

const count = (number: number, one: string, many: string) => (number ? `${number} ${number === 1 ? one : many}` : "");

/** What an administrator should know about the plugins in use, or nothing. */
export function noticeOf(plugins: readonly Plugin[]): string {
    const used = plugins.filter((plugin) => plugin.enabled);
    return [
        count(used.filter((plugin) => plugin.update).length, "plugin update", "plugin updates"),
        count(used.filter((plugin) => plugin.problem).length, "plugin for another KiCad", "plugins for another KiCad"),
    ].filter(Boolean).join(", ");
}
