import { useCallback, useMemo, useState } from "react";
import { Download, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { OptionSelect } from "@/components/ui/option-select";
import { Skeleton } from "@/components/ui/skeleton";
import { canFollowSupply } from "@/lib/roles";
import { formatDateTime } from "@/lib/format-date";
import type { User } from "@/types/auth";
import type { SavedBomCheckDetail } from "@/types/supply.generated";
import { bomCheckExportUrl, checkBomAgain, deleteBomCheck, getBomCheck } from "./bom-checks-api";
import type { FileLine } from "./bom-file-model";
import { BomLinesTable } from "./bom-lines-table";
import { LoadError } from "./load-error";
import { useFixedBomSupply } from "./use-bom-supply";
import { useLoaded } from "./use-loaded";

/** A saved check of a BOM file, as one of its readings found it, with what changed since the one before. */
export function SavedBomCheckView({ id, reading, user, onReading, onDeleted }: {
  id: string; reading: string | null; user: User | null; onReading: (reading: string | null) => void; onDeleted: () => void;
}) {
  const fetcher = useCallback((signal: AbortSignal) => getBomCheck(id, reading, signal), [id, reading]);
  const loaded = useLoaded(`bom-checks/${id}/${reading ?? "last"}`, fetcher, "Could not open the saved check", { refreshEvery: 5000, refreshWhile: (check) => !check.reading.settled });
  return (
    <div className="themed-scrollbar h-full space-y-3 overflow-y-auto p-4">
      {loaded.status === "loading" ? <Skeleton className="h-48 w-full" aria-label="Loading the check" /> : null}
      {loaded.status === "error" ? <LoadError error={loaded.error} onRetry={loaded.retry} /> : null}
      {loaded.data ? <Opened check={loaded.data} user={user} onReading={onReading} onDeleted={onDeleted} refresh={loaded.refresh} /> : null}
    </div>
  );
}

function Opened({ check, user, onReading, onDeleted, refresh }: {
  check: SavedBomCheckDetail; user: User | null; onReading: (reading: string | null) => void; onDeleted: () => void; refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const shown = check.reading;
  const lines = useMemo<FileLine[]>(() => check.lines.map((line) => ({ ...line })), [check.lines]);
  const supply = useFixedBomSupply(lines, shown.lookup, user, refresh);
  const running = check.readings.some((item) => !item.settled);
  const changed = Object.keys(shown.changes).length;

  const act = async (work: () => Promise<unknown>, done: () => void) => {
    setBusy(true);
    setDeleting(false);
    try {
      await work();
      done();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-semibold">{check.name}</h3>
        <span className="text-xs text-muted-foreground">{check.file_name ? `${check.file_name} · ` : ""}{check.build_quantity.toLocaleString()} {check.build_quantity === 1 ? "board" : "boards"}</span>
        <OptionSelect
          label="Checked on"
          size="sm"
          value={shown.id}
          options={check.readings.map((item) => ({ value: item.id, label: `${formatDateTime(item.checked_at)}${item.settled ? "" : " (checking)"}` }))}
          onChange={(id) => onReading(id === check.readings[0].id ? null : id)}
        />
        <div className="ml-auto flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="sm" variant="outline" disabled={!shown.settled}><Download className="h-4 w-4" />Export</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild><a href={bomCheckExportUrl(check.id, shown.id, "xlsx")} download>Excel (XLSX)</a></DropdownMenuItem>
              <DropdownMenuItem asChild><a href={bomCheckExportUrl(check.id, shown.id, "csv")} download>CSV</a></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {canFollowSupply(user?.role) ? (
            <Button size="sm" variant="outline" disabled={busy || running} onClick={() => void act(() => checkBomAgain(check.id), () => onReading(null))}>
              {busy || running ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}Check again
            </Button>
          ) : null}
          {check.can_delete ? (
            <Button size="icon-sm" variant="ghost" aria-label="Delete check" title="Delete check" disabled={busy} onClick={() => setDeleting(true)}><Trash2 className="h-4 w-4" /></Button>
          ) : null}
        </div>
      </div>
      <p role="status" className="text-xs text-muted-foreground">
        {shown.settled
          ? shown.compared_to ? `${changed.toLocaleString()} ${changed === 1 ? "part" : "parts"} changed since ${formatDateTime(shown.compared_to)}` : `Checked by ${shown.checked_by_name}`
          : shown.progress ? `Checking: ${shown.progress.done} of ${shown.progress.total} parts read` : "Checking"}
      </p>
      <BomLinesTable supply={supply} build={check.build_quantity} user={user} changes={shown.compared_to ? shown.changes : undefined} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete Check"
        description={`"${check.name}" and its ${check.readings.length} ${check.readings.length === 1 ? "reading" : "readings"} are deleted for everyone.`}
        confirmLabel="Delete"
        onConfirm={() => void act(() => deleteBomCheck(check.id), onDeleted)}
      />
    </>
  );
}
