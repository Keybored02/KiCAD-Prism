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
export function BomFileView({ user, onOpenCheck }: { user: User | null; onOpenCheck: (id: string) => void }) {
  const [rows, setRows] = useState<string[][]>([]);
  const [fileName, setFileName] = useState("");
  const [header, setHeader] = useState(true);
  const [mapping, setMapping] = useState<Mapping>({ manufacturer: null, mpn: null, lcsc: null, quantity: null, references: null });
  const { error, run } = useConnectorSubmit();
  const [dragging, setDragging] = useState(false);

  const columns = rows[0]?.map((name, index) => ({ id: `column-${index}`, index, name: header ? name.trim() || `Column ${index + 1}` : `Column ${index + 1}` })) ?? [];
  const body = header ? rows.slice(1) : rows;
  // Rows, the header flag and the mapping are what the lines come from; a new `body` array alone must not invalidate a check.
  const built = useMemo(() => buildFileLines(header ? rows.slice(1) : rows, mapping), [rows, header, mapping]);

  const choose = async (file: File) => {
    if (file.size > MAX_FILE_BYTES) {
      setRows([]);
      await run(async () => { throw new Error("The file is larger than 2 MB."); });
      return;
    }
    let parsed: string[][];
    try {
      parsed = (await readTableFile(file)).slice(0, MAX_FILE_ROWS + 1);
    } catch {
      setRows([]);
      await run(async () => { throw new Error("That file could not be read as a spreadsheet or a delimited text file."); });
      return;
    }
    setRows(parsed);
    setFileName(file.name);
    if (parsed.length > 0) setMapping(guessMapping(parsed[0]));
  };

  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void choose(file);
  };

  return (
    <div className="themed-scrollbar h-full space-y-4 overflow-y-auto p-4">
      <div
        data-testid="bom-drop-zone"
        className={cn(
          "flex items-center gap-2 border border-dashed text-center transition-colors",
          rows.length > 0 ? "flex-wrap px-3 py-2" : "flex-col px-6 py-8",
          dragging ? "border-primary bg-primary/5" : "bg-muted/20",
        )}
        onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
      >
        <Upload className={cn("text-muted-foreground", rows.length > 0 ? "h-4 w-4" : "h-8 w-8")} />
        <p className="text-sm font-medium">{dragging ? "Drop the file to read it" : rows.length > 0 ? fileName : "Drop a BOM file here"}</p>
        {rows.length > 0 ? null : <p className="text-xs text-muted-foreground">XLSX or CSV · 2 MB</p>}
        <input id="bom-file" type="file" accept=".csv,.tsv,.txt,.xlsx,.xlsm,text/csv" className="sr-only" aria-label="BOM file" onChange={(event) => { const file = event.target.files?.[0]; if (file) void choose(file); event.target.value = ""; }} />
        <Button type="button" variant="outline" size="sm" onClick={() => document.getElementById("bom-file")?.click()}>
          <FileSpreadsheet className="h-4 w-4" />{rows.length > 0 ? "Choose another file" : "Choose file"}
        </Button>
      </div>
      {rows.length > 0 ? (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">{body.length.toLocaleString()} {body.length === 1 ? "row" : "rows"}{rows.length > MAX_FILE_ROWS ? ` (only the first ${MAX_FILE_ROWS.toLocaleString()} are read)` : ""}.</p>
          <div className="flex items-center gap-2">
            <Checkbox id="bom-header" checked={header} onCheckedChange={(value) => setHeader(value === true)} />
            <Label htmlFor="bom-header" className="font-normal">The first row is a header</Label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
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
          </div>
          <BomLinesCheck
            lines={built.lines}
            fileName={fileName}
            onSaved={onOpenCheck}
            user={user}
            ready={mapping.mpn !== null || mapping.lcsc !== null}
            note={built.skipped > 0 ? `${built.skipped.toLocaleString()} ${built.skipped === 1 ? "row" : "rows"} without a part number or LCSC number left out.` : null}
          />
        </div>
      ) : <SavedBomChecks onOpen={onOpenCheck} />}
      {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}
    </div>
  );
}
