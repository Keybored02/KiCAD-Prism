import { useDeferredValue } from "react";
import { Search } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { useServerState } from "@/lib/server-state";

import { REPOSITORIES_KEY, searchPlugins } from "./api";
import type { AvailablePlugin } from "./types";

/** The plugins of KiCad's repository and the others, to install one. */
export function AvailablePlugins({ search, repository, installed, busy, onInstall }: {
    search: string;
    /** The id of one repository, or empty for all. */
    repository: string;
    installed: ReadonlySet<string>;
    busy: boolean;
    onInstall: (plugin: AvailablePlugin) => void;
}) {
    const text = useDeferredValue(search.trim());
    const read = useServerState([...REPOSITORIES_KEY, "plugins", text, repository], (signal) => searchPlugins(text, repository, signal), { keepPrevious: true });

    if (read.error && !read.data) return <LoadError error={read.error.message} onRetry={() => void read.refresh()} />;
    if (!read.data) return <LoadingState label="Loading plugins" />;
    if (read.data.length === 0) return <EmptyState icon={Search} title="No plugins match" />;
    return (
        <ul className="divide-y rounded-lg border">
            {read.data.map((plugin) => {
                const { tested } = plugin;
                return (
                <li key={`${plugin.repository}/${plugin.identifier}`} className="flex items-start justify-between gap-3 p-3">
                    <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-medium">{plugin.name}</span>
                            <span className="text-muted-foreground">{tested?.pypi ? "from PyPI" : plugin.version}</span>
                            {tested && <Badge variant="outline">Tested on KiCad {tested.kicad}</Badge>}
                            {plugin.problem && !tested?.pypi && <Badge variant="warning">{plugin.problem}</Badge>}
                        </p>
                        <p className="text-sm text-muted-foreground">{plugin.description}</p>
                        {tested?.note && <p className="text-sm text-muted-foreground">{tested.note}</p>}
                        <p className="text-xs text-muted-foreground">{plugin.author}</p>
                    </div>
                    {installed.has(plugin.plugin) ? (
                        <span className="shrink-0 text-sm text-muted-foreground">Installed</span>
                    ) : (
                        <Button
                            size="sm" variant="outline" className="shrink-0" disabled={busy}
                            aria-label={`Install ${plugin.name}`} onClick={() => onInstall(plugin)}
                        >
                            Install
                        </Button>
                    )}
                </li>
                );
            })}
        </ul>
    );
}
