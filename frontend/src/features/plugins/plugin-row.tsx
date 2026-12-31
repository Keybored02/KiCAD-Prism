import { useState } from "react";
import { MoreHorizontal } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ProgressBar } from "@/components/ui/progress-bar";
import { useJob } from "@/features/workflows/use-job";

import { isInstalling } from "./status";
import type { Plugin } from "./types";

export interface PluginActions {
    update: (plugin: Plugin) => void;
    showVersions: (plugin: Plugin) => void;
    nameCommands: (plugin: Plugin) => void;
    changePackages: (plugin: Plugin) => void;
    togglePin: (plugin: Plugin) => void;
    toggle: (plugin: Plugin) => void;
    remove: (plugin: Plugin) => void;
    /** Install its package on PyPI, which has the command this one lacks, in its place. */
    switchToPypi: (plugin: Plugin) => void;
}

interface PluginRowProps {
    plugin: Plugin;
    /** Where it comes from. */
    from: string;
    busy: boolean;
    actions: PluginActions;
}

/** An installed plugin, with the commands it gives to workflows. */
export function PluginRow({ plugin, from, busy, actions }: PluginRowProps) {
    const { about, job, version, update } = plugin;
    const installing = isInstalling(plugin);
    const failed = job?.status === "failed";
    const pypi = plugin.source.kind === "repository" ? plugin.tested?.pypi : "";
    const extras = plugin.source.extras ?? [];
    return (
        <li className="flex flex-col gap-2 rounded-lg border p-4">
            <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium">{plugin.name}</span>
                        {version && <span className="text-sm text-muted-foreground">{version}</span>}
                        <PluginBadge plugin={plugin} />
                    </div>
                    {plugin.commands.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                            {plugin.commands.map((command) => (
                                <code key={command} className="rounded bg-muted px-1.5 py-0.5 text-xs">{command}</code>
                            ))}
                        </div>
                    )}
                    {about.summary && <p className="text-sm text-muted-foreground">{about.summary}</p>}
                    <p className="break-words text-xs text-muted-foreground">{extras.length > 0 ? `${from}, with ${extras.join(", ")}` : from}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                    {update && !installing && (
                        <Button size="sm" variant="outline" disabled={busy} aria-label={`Update ${plugin.name}`} onClick={() => actions.update(plugin)}>
                            Update
                        </Button>
                    )}
                    <Menu plugin={plugin} busy={busy} actions={actions} />
                </div>
            </div>
            {installing && (
                <div className="flex flex-col gap-1">
                    <ProgressBar value={job?.percent ?? 0} label={`Installing ${plugin.name}`} />
                    <p className="text-xs text-muted-foreground">{job?.message}</p>
                </div>
            )}
            {failed && job && <Failure jobId={job.job_id} error={job.error ?? "The installation failed"} />}
            {version && plugin.commands.length === 0 && !installing && (
                pypi ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm text-muted-foreground">Its command is in the package on PyPI, {pypi}.</p>
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => actions.switchToPypi(plugin)}>Switch to it</Button>
                    </div>
                ) : <p className="text-sm text-muted-foreground">
                    {about.starts.length > 0 ? "It names no command. Name one from Commands." : "Prism found no file to start."}
                </p>
            )}
            {plugin.problem && <p className="text-sm text-muted-foreground">{plugin.problem}.</p>}
            {plugin.check_error && <p className="break-words text-sm text-muted-foreground">Could not look for updates: {plugin.check_error}</p>}
            {version && !plugin.ready && !installing && (
                <p className="text-sm text-destructive">Its files aren&apos;t on the server. Install it again from Versions.</p>
            )}
        </li>
    );
}

function PluginBadge({ plugin }: { plugin: Plugin }) {
    if (isInstalling(plugin)) return <Badge variant="secondary">Installing</Badge>;
    if (plugin.job?.status === "failed") return <Badge variant="destructive">{plugin.version ? "Update failed" : "Not installed"}</Badge>;
    if (!plugin.enabled) return <Badge variant="secondary">Off</Badge>;
    if (plugin.commands.length === 0) return <Badge variant="warning">No commands</Badge>;
    if (plugin.update) return <Badge variant="info">Update to {plugin.update}</Badge>;
    return plugin.pinned ? <Badge variant="outline">Pinned</Badge> : null;
}

function Menu({ plugin, busy, actions }: Omit<PluginRowProps, "from">) {
    const installed = plugin.version !== "";
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" disabled={busy} aria-label={`Actions for ${plugin.name}`}>
                    <MoreHorizontal className="h-4 w-4" />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => actions.showVersions(plugin)}>Versions</DropdownMenuItem>
                {plugin.about.starts.length > 0 && <DropdownMenuItem onSelect={() => actions.nameCommands(plugin)}>Commands</DropdownMenuItem>}
                {installed && <DropdownMenuItem onSelect={() => actions.changePackages(plugin)}>Extra packages</DropdownMenuItem>}
                {installed && <DropdownMenuItem onSelect={() => actions.togglePin(plugin)}>{plugin.pinned ? "Unpin" : "Pin this version"}</DropdownMenuItem>}
                {installed && <DropdownMenuItem onSelect={() => actions.toggle(plugin)}>{plugin.enabled ? "Turn off" : "Turn on"}</DropdownMenuItem>}
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive" onSelect={() => actions.remove(plugin)}>Remove</DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

function Failure({ jobId, error }: { jobId: string; error: string }) {
    const [open, setOpen] = useState(false);
    return (
        <div className="flex flex-col items-start gap-2">
            <p className="break-words text-sm text-destructive">{error}</p>
            <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide log" : "Show log"}</Button>
            {open && <Log key={jobId} jobId={jobId} />}
        </div>
    );
}

function Log({ jobId }: { jobId: string }) {
    const { logs, error } = useJob(jobId);
    return (
        <pre aria-label="Installation log" className="themed-scrollbar max-h-64 w-full overflow-auto whitespace-pre-wrap break-all rounded-md border bg-muted/30 p-3 font-mono text-xs leading-5">
            {error ?? logs.join("\n")}
        </pre>
    );
}
