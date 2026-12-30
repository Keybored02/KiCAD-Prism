import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import type { Plugin } from "./types";

const stem = (file: string) => (file.split("/").pop() ?? file).replace(/\.py$/, "");

/** Most KiCad plugins declare no command. An administrator names one for a file that can be started. */
export function CommandsDialog({ plugin, busy, onSave, onClose }: {
    plugin: Plugin;
    busy: boolean;
    onSave: (starts: Record<string, string>) => void;
    onClose: () => void;
}) {
    const id = useId();
    const files = [...new Set([...Object.values(plugin.starts), ...plugin.about.starts])];
    const [names, setNames] = useState<Record<string, string>>(() =>
        Object.fromEntries(files.map((file) => [file, Object.keys(plugin.starts).find((name) => plugin.starts[name] === file) ?? ""])));
    const starts = () => {
        const chosen: Record<string, string> = {};
        for (const [file, name] of Object.entries(names)) if (name) chosen[name] = file;
        return chosen;
    };

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle>Commands of {plugin.name}</DialogTitle>
                    <DialogDescription>
                        The plugin declares none. Name the file that workflows should start, and leave the others empty.
                    </DialogDescription>
                </DialogHeader>
                <form
                    className="flex flex-col gap-4"
                    onSubmit={(event) => {
                        event.preventDefault();
                        onSave(starts());
                    }}
                >
                    <div className="themed-scrollbar flex max-h-80 flex-col gap-3 overflow-y-auto p-px">
                        {files.map((file, index) => (
                            <div key={file} className="flex flex-col gap-1.5">
                                <Label htmlFor={`${id}-${index}`} className="break-all font-mono text-xs">{file}</Label>
                                <Input
                                    id={`${id}-${index}`} value={names[file]} placeholder={stem(file)} pattern="[A-Za-z0-9_][A-Za-z0-9_.+\-]*"
                                    title="Letters, digits and _ . + -"
                                    onChange={(event) => setNames({ ...names, [file]: event.target.value })}
                                />
                            </div>
                        ))}
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
                        <Button type="submit" disabled={busy}>Save</Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
