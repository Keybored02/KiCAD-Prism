import { useMemo, useState, type DragEvent } from "react";
import { FileSpreadsheet, Upload } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { OptionSelect } from "@/components/ui/option-select";
import { cn } from "@/lib/utils";
import type { User } from "@/types/auth";
import {
  buildFileLines, guessMapping, MAX_FILE_BYTES, MAX_FILE_ROWS, type Mapping, type Role,
} from "./bom-file-model";
import { readTableFile } from "./bom-file-read";
import { BomLinesCheck } from "./bom-lines-check";
import { FoldSection } from "./fold-section";
import { HeaderActions } from "./header-actions";
import { SavedBomChecks } from "./saved-bom-checks";
import { useConnectorSubmit } from "./use-connector-submit";

// A row needs one of the two numbers, so neither is marked optional.
const ROLES: ReadonlyArray<{ role: Role; label: string; required: boolean }> = [
  { role: "mpn", label: "Manufacturer part number", required: true },
  { role: "manufacturer", label: "Manufacturer", required: false },
  { role: "lcsc", label: "LCSC number", required: true },
  { role: "quantity", label: "Quantity per board", required: false },
  { role: "references", label: "References", required: false },
];

/** Supply > Tracking > BOM File. Check a BOM that is not in a project: pick the columns, and see what it would cost and whether it can be built. */
export function BomFileView({ user, headerSlot, onOpenCheck }: { user: User | null; headerSlot?: HTMLElement | null; onOpenCheck: (id: string) => void }) {
  const [rows, setRows] = useState<string[][]>([]);
  const [fileName, setFileName] = useState("");
  const [header, setHeader] = useState(true);
  const [mapping, setMapping] = useState<Mapping>({ manufacturer: null, mpn: null, lcsc: null, quantity: null, references: null });
  const { error, run } = useConnectorSubmit();
  const [dragging, setDragging] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(true);

  const columns = rows[0]?.map((name, index) => ({ id: `column-${index}`, index, name: header ? name.trim() || `Column ${index + 1}` : `Column ${index + 1}` })) ?? [];
  const body = header ? rows.slice(1) : rows;
  // Rows, the header flag and the mapping are what the lines come from; a new `body` array alone must not invalidate a check.
  const built = useMemo(() => buildFileLines(header ? rows.slice(1) : rows, mapping), [rows, header, mapping]);

  const choose = async (file: File) => {
    if (file.size > MAX_FILE_BYTES) {
      setRows([]);
      await run(async () => { throw new Error("Larger than 2 MB"); });
      return;
    }
    let parsed: string[][];
    try {
      parsed = (await readTableFile(file)).slice(0, MAX_FILE_ROWS + 1);
    } catch {
      setRows([]);
      await run(async () => { throw new Error("Not a valid XLSX or CSV file"); });
      return;
    }
    setRows(parsed);
    setFileName(file.name);
    setColumnsOpen(true);
    if (parsed.length > 0) setMapping(guessMapping(parsed[0]));
  };

  const facts = [
    fileName,
    `${body.length.toLocaleString()} ${body.length === 1 ? "row" : "rows"}${rows.length > MAX_FILE_ROWS ? `, first ${MAX_FILE_ROWS.toLocaleString()} read` : ""}`,
    built.skipped > 0 ? `${built.skipped.toLocaleString()} left out: no part number` : "",
  ].filter(Boolean).join(" · ");
  const pick = () => document.getElementById("bom-file")?.click();

  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void choose(file);
  };

  return (
    // A file can be dropped anywhere on the page, also to replace the one that is read.
    <div
      data-testid="bom-drop-zone"
      className={cn("themed-scrollbar h-full space-y-6 overflow-y-auto p-4", dragging && "bg-primary/5 ring-1 ring-inset ring-primary")}
      onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={drop}
    >
      <input id="bom-file" type="file" accept=".csv,.tsv,.txt,.xlsx,.xlsm,text/csv" className="sr-only" aria-label="BOM file" onChange={(event) => { const file = event.target.files?.[0]; if (file) void choose(file); event.target.value = ""; }} />
      {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}
      {rows.length > 0 ? (
        <>
          <HeaderActions slot={headerSlot}><Button type="button" variant="outline" onClick={pick}><FileSpreadsheet className="h-4 w-4" />Choose another file</Button></HeaderActions>
          <FoldSection title="Columns" open={columnsOpen} onOpenChange={setColumnsOpen} actions={<span className="text-xs text-muted-foreground">{facts}</span>}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
              {ROLES.map(({ role, label, required }) => (
                <div key={role} className="space-y-1">
                  <Label htmlFor={`map-${role}`} className="text-xs">{label}{required ? "" : " (optional)"}</Label>
                  <OptionSelect
                    id={`map-${role}`}
                    className="w-full"
                    value={String(mapping[role] ?? "")}
                    onChange={(next) => setMapping({ ...mapping, [role]: next === "" ? null : Number(next) })}
                    options={[
                      { value: "", label: required ? "Choose a column" : "None" },
                      ...columns.map((column) => ({ value: String(column.index), label: column.name })),
                    ]}
                  />
                </div>
              ))}
              <div className="flex items-end gap-2 pb-2">
                <Checkbox id="bom-header" checked={header} onCheckedChange={(value) => setHeader(value === true)} />
                <Label htmlFor="bom-header" className="text-xs">First row is a header</Label>
              </div>
            </div>
          </FoldSection>
          <BomLinesCheck
            lines={built.lines} fileName={fileName} user={user} ready={mapping.mpn !== null || mapping.lcsc !== null}
            headerSlot={headerSlot} onAsk={() => setColumnsOpen(false)} onSaved={onOpenCheck}
          />
        </>
      ) : (
        <>
          <div className="flex flex-col items-center gap-2 border border-dashed bg-muted/20 px-6 py-8 text-center">
            <Upload className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm font-medium">{dragging ? "Drop the file to read it" : "Drop a BOM file here"}</p>
            <p className="text-xs text-muted-foreground">XLSX or CSV · 2 MB</p>
            <Button type="button" variant="outline" size="sm" onClick={pick}><FileSpreadsheet className="h-4 w-4" />Choose file</Button>
          </div>
          <SavedBomChecks onOpen={onOpenCheck} />
        </>
      )}
    </div>
  );
}
