import { useState } from "react";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveBomCheck } from "./bom-checks-api";
import type { BomLineDetail } from "./bom-supply";

/** Saves the lines of a checked BOM file with what was found, under a name. The file itself is not sent. */
export function SaveBomCheck({ lines, fileName, build, onSaved }: { lines: readonly BomLineDetail[]; fileName: string; build: number; onSaved: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const saved = await saveBomCheck({
        name: name.trim(), file_name: fileName, build_quantity: build,
        lines: lines.map(({ key, manufacturer, mpn, lcsc, quantity, references }) => ({ key, manufacturer, mpn, lcsc: lcsc ?? "", quantity, references })),
      });
      onSaved(saved.id);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "Could not save the check");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="outline" onClick={() => { setName(fileName.replace(/\.[^.]+$/, "").slice(0, 120)); setOpen(true); }}><Save className="h-4 w-4" />Save check</Button>
      <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Save Check</DialogTitle>
            <DialogDescription className="sr-only">Keeps the lines and what was found, under a name</DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); if (name.trim() && !busy) void save(); }}>
            <div className="space-y-1">
              <Label htmlFor="bom-check-name">Name</Label>
              <Input id="bom-check-name" maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || !name.trim()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
