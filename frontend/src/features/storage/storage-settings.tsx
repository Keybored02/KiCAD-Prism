import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { useLibraryActions } from "@/features/kicad-libraries/use-kicad-libraries";
import { formatBytes } from "@/lib/file-utils";
import { useServerState } from "@/lib/server-state";

import { deleteAfter, readOldFiles, readStorage, STORAGE_KEY, type Amount, type OldFiles, type Storage } from "./api";

const MAX_DAYS = 3650;
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const ROWS: readonly { key: keyof Storage["used"]; label: string; counted: string }[] = [
    { key: "builds", label: "Release builds", counted: "build" },
    { key: "runs", label: "Workflow runs", counted: "run" },
    { key: "plugins", label: "Plugins", counted: "file" },
    { key: "files", label: "Files uploaded for workflows", counted: "file" },
];

/** What Prism keeps of releases, workflow runs and plugins, and after how many days the old files go. */
export function StorageSettings() {
    const read = useServerState(STORAGE_KEY, readStorage);
    const storage = read.data;

    return (
        <section className="flex flex-col gap-4">
            <div>
                <Heading level="section">Storage</Heading>
                <p className="max-w-xl text-sm text-muted-foreground">What releases, workflows and plugins take on this server.</p>
            </div>
            {read.error && !storage && <LoadError error={read.error.message} onRetry={() => void read.refresh()} />}
            {read.loading && <LoadingState label="Loading the storage" />}
            {storage && (
                <>
                    <ul aria-label="Storage" className="divide-y rounded-lg border">
                        {ROWS.map(({ key, label, counted }) => (
                            <li key={key} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                                <span className="font-medium">{label}</span>
                                <Used amount={storage.used[key]} counted={counted} />
                            </li>
                        ))}
                    </ul>
                    <OldFilesForm key={storage.delete_after_days} saved={storage.delete_after_days} onSaved={read.refresh} />
                </>
            )}
        </section>
    );
}

function Used({ amount, counted }: { amount: Amount; counted: string }) {
    if (!amount.count) return <span className="text-xs text-muted-foreground">None</span>;
    return <span className="text-xs text-muted-foreground">{plural(amount.count, counted)} · {formatBytes(amount.bytes)}</span>;
}

function OldFilesForm({ saved, onSaved }: { saved: number | null; onSaved: () => Promise<void> }) {
    const { busy, run } = useLibraryActions(onSaved);
    const [text, setText] = useState(String(saved ?? 90));
    const days = Number(text);
    const valid = Number.isInteger(days) && days >= 1 && days <= MAX_DAYS;
    const old = useServerState(valid ? [...STORAGE_KEY, "old", days] : null, (signal) => readOldFiles(days, signal));
    const save = (after: number | null) => void run(() => deleteAfter(after), "Could not save the setting");

    return (
        <form
            aria-label="Old files"
            className="flex flex-col gap-3 rounded-lg border p-4"
            onSubmit={(event) => { event.preventDefault(); if (valid) save(days); }}
        >
            <div>
                <p className="flex items-center gap-2 text-sm font-medium">
                    Delete old files <Badge variant={saved === null ? "outline" : "success"}>{saved === null ? "Off" : "On"}</Badge>
                </p>
                <p className="mt-1 max-w-xl text-sm text-muted-foreground">
                    Once a day, Prism deletes the files of old release builds, and the plugin versions and uploaded files that nothing uses.
                    It never touches a build that is published, signed off, or the latest that succeeded in its project. The others stay in
                    the history without their files.
                </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <Label htmlFor="storage-days">Delete them after</Label>
                <Input
                    id="storage-days" type="number" min={1} max={MAX_DAYS} className="h-8 w-24"
                    value={text} onChange={(event) => setText(event.target.value)}
                />
                <span className="text-xs">days</span>
                <Button type="submit" size="sm" disabled={busy || !valid || days === saved}>{saved === null ? "Turn on" : "Save"}</Button>
                {saved !== null && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => save(null)}>Turn off</Button>}
            </div>
            <p className="min-h-4 text-xs text-muted-foreground" role="status">
                {!valid ? `From 1 to ${MAX_DAYS} days` : (old.error?.message ?? (old.data && whatGoes(old.data, days)))}
            </p>
        </form>
    );
}

function whatGoes({ builds, plugins, files }: OldFiles, days: number): string {
    const parts = [
        [builds, "release build"], [plugins, "plugin file"], [files, "uploaded file"],
    ].flatMap(([amount, name]) => {
        const { count, bytes } = amount as Amount;
        return count ? [`${plural(count, name as string)} (${formatBytes(bytes)})`] : [];
    });
    return parts.length ? `Old enough now: ${parts.join(", ")}.` : `Nothing to delete is older than ${plural(days, "day")}.`;
}
