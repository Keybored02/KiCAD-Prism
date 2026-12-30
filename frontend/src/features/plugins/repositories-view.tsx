import { useId, useState } from "react";
import { Plus, RefreshCw, Trash2 } from "lucide-react";

import { formatCommentTimestamp } from "@/components/comment-date";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, useConfirmTarget } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { invalidateServerState, type ServerRead } from "@/lib/server-state";
import { useLibraryActions } from "@/features/kicad-libraries/use-kicad-libraries";

import { addRepository, refreshRepository, removeRepository, REPOSITORIES_KEY } from "./api";
import type { PluginRepository } from "./types";

const readAgain = () => invalidateServerState(REPOSITORIES_KEY);

/** The repositories plugins come from: KiCad's own, and others in the same format. */
export function RepositoriesView({ read }: { read: ServerRead<PluginRepository[]> }) {
    const id = useId();
    const [url, setUrl] = useState("");
    const { busy, run } = useLibraryActions(readAgain);
    const add = async () => {
        if (await run(() => addRepository(url.trim()), "Could not add the repository")) setUrl("");
    };
    const removing = useConfirmTarget<PluginRepository>();

    return (
        <>
            {read.error && !read.data && <LoadError error={read.error.message} onRetry={() => void read.refresh()} />}
            {read.loading && <LoadingState label="Loading the repositories" />}
            <ul className="divide-y rounded-lg border empty:hidden">
                {read.data?.map((repository) => (
                    <li key={repository.id} className="flex items-start justify-between gap-3 p-3">
                        <div className="min-w-0">
                            <p className="text-sm font-medium">{repository.name}</p>
                            <p className="break-all text-xs text-muted-foreground">{repository.url}</p>
                            <p className="text-xs text-muted-foreground">
                                {repository.checked_at ? `${repository.plugins} plugins, read ${formatCommentTimestamp(repository.checked_at)}` : "Not read yet"}
                            </p>
                            {repository.error && <p className="break-words text-sm text-destructive">{repository.error}</p>}
                        </div>
                        <div className="flex shrink-0 gap-1">
                            <Button
                                size="icon" variant="ghost" disabled={busy} aria-label={`Read ${repository.name} again`} title="Read again"
                                onClick={() => void run(() => refreshRepository(repository), "Could not read the repository")}
                            >
                                <RefreshCw className="h-4 w-4" />
                            </Button>
                            <Button
                                size="icon" variant="ghost" disabled={busy} aria-label={`Remove ${repository.name}`} title="Remove"
                                onClick={() => removing.request(repository)}
                            >
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </div>
                    </li>
                ))}
            </ul>
            <form
                className="flex max-w-xl items-end gap-2"
                onSubmit={(event) => {
                    event.preventDefault();
                    void add();
                }}
            >
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <Label htmlFor={id}>Address</Label>
                    <Input
                        id={id} type="url" required value={url} placeholder="https://example.org/repository.json" pattern="https://.+"
                        title="An address that starts with https://" onChange={(event) => setUrl(event.target.value)}
                    />
                </div>
                <Button type="submit" variant="outline" disabled={busy}><Plus className="mr-1 h-4 w-4" /> Add repository</Button>
            </form>
            <ConfirmDialog
                open={removing.open}
                onOpenChange={(next) => { if (!next) removing.clear(); }}
                title="Remove repository"
                description={`The plugins installed from ${removing.target?.name ?? "it"} keep working, without newer versions.`}
                confirmLabel="Remove repository"
                busy={busy}
                onConfirm={() => {
                    const target = removing.target;
                    if (target) void run(() => removeRepository(target), "Could not remove the repository").then(removing.clear);
                }}
            />
        </>
    );
}
