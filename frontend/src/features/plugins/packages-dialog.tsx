import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { extrasOf } from "./status";
import type { Plugin } from "./types";

/** Packages of PyPI that a plugin uses without asking for them. They go in with the plugin, away from the others'. */
export function PackagesDialog({ plugin, busy, onSave, onClose }: {
    plugin: Plugin;
    busy: boolean;
    onSave: (extras: string[]) => void;
    onClose: () => void;
}) {
    const id = useId();
    const [text, setText] = useState(() => plugin.source.extras?.join(", ") ?? "");
    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>Extra packages of {plugin.name}</DialogTitle>
                    <DialogDescription>From PyPI, separated by commas. Prism installs the plugin again.</DialogDescription>
                </DialogHeader>
                <form
                    className="flex flex-col gap-4"
                    onSubmit={(event) => {
                        event.preventDefault();
                        onSave(extrasOf(text));
                    }}
                >
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor={id}>Packages</Label>
                        <Input id={id} value={text} placeholder="PcbDraw, numpy<3" onChange={(event) => setText(event.target.value)} />
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
                        <Button type="submit" disabled={busy}>Install again</Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
