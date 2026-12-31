import { useState } from "react";
import { ArrowLeft, Plus, Puzzle, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConfirmDialog, useConfirmTarget } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { OptionSelect } from "@/components/ui/option-select";
import { SEGMENT_GROUP, segmentItem } from "@/components/ui/studio-tabs";
import { useLibraryActions } from "@/features/kicad-libraries/use-kicad-libraries";
import { useServerState } from "@/lib/server-state";

import { addPlugin, applyVersion, checkPlugins, installVersion, listPlugins, listRepositories, PLUGINS_KEY, removePlugin, REPOSITORIES_KEY, updatePlugin } from "./api";
import { AvailablePlugins } from "./available-plugins";
import { CommandsDialog } from "./commands-dialog";
import { InstallForm } from "./install-form";
import { PackagesDialog } from "./packages-dialog";
import { PluginRow, type PluginActions } from "./plugin-row";
import { PluginVersions } from "./plugin-versions";
import { RepositoriesView } from "./repositories-view";
import { sourceText } from "./status";
import type { Plugin } from "./types";

type View = "installed" | "available" | "install" | "repositories";
const TABS = [{ value: "installed", label: "Installed" }, { value: "available", label: "Available" }] as const;
const POLL_MS = 3000;

async function lookForUpdates() {
    const found = (await checkPlugins()).filter((plugin) => plugin.update).length;
    toast.success(found ? `${found} ${found === 1 ? "update" : "updates"} found` : "No updates");
}

/** Plugins add commands to workflows. Administrators install them here, as in KiCad's own manager. */
export function PluginsSettings() {
    const read = useServerState(PLUGINS_KEY, listPlugins, { pollMs: POLL_MS, whileVisible: true });
    const repositories = useServerState(REPOSITORIES_KEY, listRepositories);
    const { busy, run } = useLibraryActions(read.refresh);
    const [view, setView] = useState<View>("installed");
    const [search, setSearch] = useState("");
    const [repository, setRepository] = useState("");
    const [dialog, setDialog] = useState<{ kind: "versions" | "commands" | "packages"; id: string } | null>(null);
    const removing = useConfirmTarget<Plugin>();

    const plugins = read.data;
    const chosen = plugins?.find((one) => one.id === dialog?.id);
    const words = search.toLowerCase().split(/\s+/);
    const shown = plugins?.filter((one) => words.every((word) => [one.name, one.about.summary, ...one.commands].join(" ").toLowerCase().includes(word)));

    const actions: PluginActions = {
        update: (plugin) => void run(() => installVersion(plugin, plugin.update), "Could not update the plugin"),
        showVersions: ({ id }) => setDialog({ kind: "versions", id }),
        nameCommands: ({ id }) => setDialog({ kind: "commands", id }),
        changePackages: ({ id }) => setDialog({ kind: "packages", id }),
        togglePin: (plugin) => void run(() => updatePlugin(plugin, { pinned: !plugin.pinned }), "Could not change the plugin"),
        toggle: (plugin) => void run(() => updatePlugin(plugin, { enabled: !plugin.enabled }), "Could not change the plugin"),
        remove: removing.request,
        switchToPypi: (plugin) => void run(async () => {
            const name = plugin.tested?.pypi;
            if (!name) return;
            if (!plugins?.some(({ source }) => source.kind === "pypi" && source.package === name)) await addPlugin({ kind: "pypi", package: name });
            await removePlugin(plugin); // It has no command, so no workflow uses it.
        }, "Could not install the plugin"),
    };
    const closeAfter = (work: Promise<boolean>) => void work.then((done) => { if (done) setDialog(null); });

    if (view === "install" || view === "repositories") {
        return (
            <section className="flex flex-col gap-4">
                <Button variant="ghost" size="sm" className="self-start" onClick={() => setView("installed")}>
                    <ArrowLeft className="mr-1 h-4 w-4" /> Plugins
                </Button>
                <Heading level="section">{view === "install" ? "Install from elsewhere" : "Repositories"}</Heading>
                {view === "install" ? (
                    <InstallForm onInstalled={() => { setView("installed"); void read.refresh(); }} onCancel={() => setView("installed")} />
                ) : (
                    <RepositoriesView read={repositories} />
                )}
            </section>
        );
    }

    return (
        <section className="flex flex-col gap-4">
            <div className="flex flex-col items-start gap-3">
                <div>
                    <Heading level="section">Plugins</Heading>
                    <p className="max-w-xl text-sm text-muted-foreground">KiCad plugins and other tools. Each one adds commands to workflows.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => setView("install")}><Plus className="mr-1 h-4 w-4" /> Install from elsewhere</Button>
                    <Button size="sm" variant="outline" onClick={() => setView("repositories")}>Repositories</Button>
                    {plugins && plugins.length > 0 && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(lookForUpdates, "Could not look for updates")}>
                            <RefreshCw className="mr-1 h-4 w-4" /> Check for updates
                        </Button>
                    )}
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <div className={SEGMENT_GROUP} role="group" aria-label="Plugins">
                    {TABS.map(({ value, label }) => (
                        <button key={value} type="button" aria-pressed={view === value} className={segmentItem(view === value)} onClick={() => setView(value)}>
                            {label}
                        </button>
                    ))}
                </div>
                <div className="relative w-56">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input type="search" aria-label="Search plugins" placeholder="Search" className="pl-8" value={search} onChange={(event) => setSearch(event.target.value)} />
                </div>
                {view === "available" && (repositories.data?.length ?? 0) > 1 && (
                    <OptionSelect
                        label="Repository" value={repository} onChange={setRepository}
                        options={[{ value: "", label: "All repositories" }, ...(repositories.data ?? []).map((one) => ({ value: String(one.id), label: one.name }))]}
                    />
                )}
            </div>

            {read.error && !plugins && <LoadError error={read.error.message} onRetry={() => void read.refresh()} />}
            {read.loading && <LoadingState label="Loading plugins" />}
            {view === "available" && plugins && (
                <AvailablePlugins
                    search={search} repository={repository} installed={new Set(plugins.map((one) => one.id))} busy={busy}
                    onInstall={({ repository_url, identifier, version }) => void run(
                        () => addPlugin({ kind: "repository", repository: repository_url, identifier }, version), "Could not install the plugin",
                    ).then((added) => { if (added) { setSearch(""); setView("installed"); } })}
                />
            )}
            {view === "installed" && plugins?.length === 0 && (
                <EmptyState icon={Puzzle} title="No plugins yet">
                    <Button size="sm" variant="outline" onClick={() => setView("available")}>See the available ones</Button>
                </EmptyState>
            )}
            {view === "installed" && plugins && plugins.length > 0 && shown?.length === 0 && <EmptyState icon={Search} title="No plugins match" />}
            {view === "installed" && shown && shown.length > 0 && (
                <ul className="flex flex-col gap-3">
                    {shown.map((plugin) => (
                        <PluginRow
                            key={plugin.id} plugin={plugin} from={sourceText(plugin, repositories.data)} busy={busy} actions={actions}
                        />
                    ))}
                </ul>
            )}

            {chosen && dialog?.kind === "versions" && (
                <PluginVersions
                    plugin={chosen} busy={busy} onClose={() => setDialog(null)}
                    onInstall={(version) => closeAfter(run(() => installVersion(chosen, version), "Could not install that version"))}
                    onUse={(version) => closeAfter(run(() => applyVersion(chosen, version), "Could not use that version"))}
                />
            )}
            {chosen && dialog?.kind === "commands" && (
                <CommandsDialog
                    plugin={chosen} busy={busy} onClose={() => setDialog(null)}
                    onSave={(starts) => closeAfter(run(() => updatePlugin(chosen, { starts }), "Could not change the commands"))}
                />
            )}
            {chosen && dialog?.kind === "packages" && (
                <PackagesDialog
                    plugin={chosen} busy={busy} onClose={() => setDialog(null)}
                    onSave={(extras) => closeAfter(run(() => installVersion(chosen, chosen.version, extras), "Could not install the packages"))}
                />
            )}
            <ConfirmDialog
                open={removing.open}
                onOpenChange={(next) => { if (!next) removing.clear(); }}
                title="Remove plugin"
                description={removing.target?.commands.length
                    ? `Workflow steps that use ${removing.target.commands.join(", ")} fail until ${removing.target.name} is installed again.`
                    : `No workflow uses ${removing.target?.name ?? "it"}: it has no commands.`}
                confirmLabel="Remove plugin"
                busy={busy}
                onConfirm={() => {
                    const target = removing.target;
                    if (target) void run(() => removePlugin(target), "Could not remove the plugin").then(removing.clear);
                }}
            />
        </section>
    );
}
