import { formatCommentTimestamp } from "@/components/comment-date";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Heading } from "@/components/ui/heading";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { formatDate } from "@/lib/format-date";
import { useServerState } from "@/lib/server-state";

import { listReleases, PLUGINS_KEY, readPlugin } from "./api";
import type { InstalledVersion, Plugin, PluginRelease } from "./types";

interface Row extends PluginRelease {
    installed?: InstalledVersion;
}

/** What the source has, and the versions on this server that it doesn't have anymore. */
function rowsOf(releases: readonly PluginRelease[], installed: readonly InstalledVersion[]): Row[] {
    const here = new Map([...installed].reverse().map((one) => [one.version, one]));
    const listed = new Set(releases.map((one) => one.version));
    const rows: Row[] = releases.map((one) => ({ ...one, installed: here.get(one.version) }));
    for (const one of [...here.values()].reverse()) {
        if (!listed.has(one.version)) rows.push({ version: one.version, published: "", prerelease: false, problem: "", installed: one });
    }
    return rows;
}

/** The versions of a plugin, to go to another one, and who changed it. */
export function PluginVersions({ plugin, busy, onInstall, onUse, onClose }: {
    plugin: Plugin;
    busy: boolean;
    onInstall: (version: string) => void;
    onUse: (version: InstalledVersion) => void;
    onClose: () => void;
}) {
    const details = useServerState([...PLUGINS_KEY, plugin.id, plugin.etag], (signal) => readPlugin(plugin, signal), { keepPrevious: true });
    const releases = useServerState([...PLUGINS_KEY, plugin.id, "releases"], (signal) => listReleases(plugin, signal));
    const { license, homepage } = plugin.about;
    const rows = rowsOf(releases.data ?? [], details.data?.versions ?? []);

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>{plugin.name}</DialogTitle>
                    <DialogDescription>
                        {license && <span>{license}</span>}
                        {license && homepage && " · "}
                        {homepage && <a href={homepage} target="_blank" rel="noreferrer" className="underline underline-offset-4">Website</a>}
                        {!license && !homepage && "Its versions, and who changed it"}
                    </DialogDescription>
                </DialogHeader>
                {releases.error && <LoadError error={releases.error.message} onRetry={() => void releases.refresh()} />}
                {details.error && <LoadError error={details.error.message} onRetry={() => void details.refresh()} />}
                {(releases.loading || details.loading) && <LoadingState label="Loading the versions" />}
                <ul aria-label="Versions" className="themed-scrollbar max-h-72 divide-y overflow-y-auto rounded-lg border empty:hidden">
                    {rows.map((row) => (
                        <li key={row.version} className="flex items-center justify-between gap-3 px-3 py-2">
                            <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                                <span className="font-medium">{row.version}</span>
                                {row.published && <span className="text-xs text-muted-foreground">{formatDate(row.published)}</span>}
                                {row.prerelease && <Badge variant="outline">Test version</Badge>}
                                {row.problem && <Badge variant="warning">{row.problem}</Badge>}
                            </p>
                            <VersionAction row={row} plugin={plugin} busy={busy} onInstall={onInstall} onUse={onUse} />
                        </li>
                    ))}
                </ul>
                {details.data && details.data.changes.length > 0 && (
                    <section aria-label="Changes" className="flex flex-col gap-2">
                        <Heading level="group">Changes</Heading>
                        <ul className="themed-scrollbar max-h-40 space-y-1 overflow-y-auto text-xs text-muted-foreground">
                            {details.data.changes.map((one) => (
                                <li key={`${one.changed_at}/${one.change}`}>
                                    <span className="text-foreground">{one.change}</span>
                                    {" · "}{[one.version, formatCommentTimestamp(one.changed_at), one.changed_by].filter(Boolean).join(" · ")}
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
            </DialogContent>
        </Dialog>
    );
}

function VersionAction({ row, plugin, busy, onInstall, onUse }: {
    row: Row;
    plugin: Plugin;
    busy: boolean;
    onInstall: (version: string) => void;
    onUse: (version: InstalledVersion) => void;
}) {
    const { installed, version } = row;
    if (version === plugin.version && plugin.ready) return <Badge variant="success">In use</Badge>;
    if (installed?.ready) {
        return <Button size="sm" variant="outline" disabled={busy} aria-label={`Use ${version}`} onClick={() => onUse(installed)}>Use</Button>;
    }
    // A file that was uploaded can only be uploaded again.
    if (plugin.source.kind === "upload") return <span className="text-xs text-muted-foreground">Not on the server</span>;
    return <Button size="sm" variant="outline" disabled={busy} aria-label={`Install ${version}`} onClick={() => onInstall(version)}>Install</Button>;
}
