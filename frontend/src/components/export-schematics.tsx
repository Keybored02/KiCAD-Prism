import { useEffect, useId, useRef, useState } from "react";
import { ExternalLink, Loader2, Printer } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fetchChecked } from "@/lib/api";
import type { ActiveSchematicPage } from "@/lib/comment-overlays";
import { isAbortError, throwIfJobFailed, watchPrismJob } from "@/lib/jobs";

interface ExportProps {
    projectId: string;
    commit?: string | null;
    variant: string | null;
    /** The sheet the viewer shows. */
    sheet: ActiveSchematicPage | null;
}

type StartedPlot = { plotId: string; jobId?: string; status: string };

/** The options of KiCad's Plot window, with its defaults. */
const DEFAULTS = {
    format: "pdf",
    sheets: "all",
    colours: "colour",
    theme: "default",
    drawingSheet: true,
    background: false,
    propertyPopups: true,
    sheetLinks: true,
    metadata: true,
};
type Options = typeof DEFAULTS;

const FORMATS = [["pdf", "PDF"], ["svg", "SVG"], ["dxf", "DXF"], ["ps", "Postscript"]] as const;
const COLOURS = [["colour", "Colour"], ["bw", "Black and white"]] as const;
const THEMES = [["default", "KiCad Default"], ["classic", "KiCad Classic"]] as const;

/** Start a plot and wait for its file; answers the file's address. */
async function plotSchematics(projectId: string, body: object, signal: AbortSignal): Promise<string> {
    const failed = "Could not export the schematics";
    const base = `/api/projects/${encodeURIComponent(projectId)}/schematic-plots`;
    const response = await fetchChecked(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
    }, failed);
    const started = await response.json() as StartedPlot;
    if (started.jobId) throwIfJobFailed(await watchPrismJob(started.jobId, { signal, intervalMs: 500 }), failed);
    return `${base}/${started.plotId}/file`;
}

/** The tab of the PDF. Browsers let a page open one only right after a click, so it opens before the PDF is ready. */
function openPdfTab(): Window | null {
    const tab = window.open("", "_blank");
    if (tab) {
        tab.document.title = "Preparing…";
        tab.document.body.textContent = "Preparing the PDF…";
    }
    return tab;
}

/** Save a file that the server sends as an attachment. */
function save(url: string) {
    const link = document.createElement("a");
    link.href = url;
    link.download = "";
    link.click();
}

function Choice({ label, value, options, onChange, disabled }: {
    label: string;
    value: string;
    options: readonly (readonly [value: string, label: string])[];
    onChange: (value: string) => void;
    disabled?: boolean;
}) {
    const id = useId();
    return (
        <>
            <Label htmlFor={id} className="font-normal">{label}</Label>
            <Select value={value} onValueChange={onChange} disabled={disabled}>
                <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                    {options.map(([option, name]) => <SelectItem key={option} value={option}>{name}</SelectItem>)}
                </SelectContent>
            </Select>
        </>
    );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
    return (
        <Label className="font-normal">
            <Checkbox checked={checked} onCheckedChange={(value) => onChange(value === true)} />
            {label}
        </Label>
    );
}

function ExportForm({ projectId, commit, variant, sheet, onClose }: ExportProps & { onClose: () => void }) {
    const [options, setOptions] = useState<Options>(DEFAULTS);
    const [exporting, setExporting] = useState(false);
    /** The PDF, when it has no tab: the browser blocked it, or it was closed. */
    const [pdf, setPdf] = useState<string | null>(null);
    const request = useRef<AbortController | null>(null);
    useEffect(() => () => request.current?.abort(), []);

    const set = (change: Partial<Options>) => setOptions((current) => ({ ...current, ...change }));
    const isPdf = options.format === "pdf";
    const blackAndWhite = options.colours === "bw";
    const locked = exporting || pdf !== null;
    const sheets = [["all", "All sheets"], ...(sheet?.page ? [["sheet", `This sheet (page ${sheet.page})`] as const] : [])] as const;

    const exportSheets = async () => {
        const controller = new AbortController();
        request.current = controller;
        const tab = isPdf ? openPdfTab() : null;
        setExporting(true);
        try {
            const { sheets: chosen, colours: _colours, ...rest } = options;
            const url = await plotSchematics(projectId, {
                ...rest,
                revision: commit || undefined,
                pages: chosen === "sheet" && sheet?.page ? [sheet.page] : undefined,
                variant: variant ?? undefined,
                blackAndWhite,
            }, controller.signal);
            if (isPdf && (!tab || tab.closed)) setPdf(url);
            else {
                if (tab) tab.location.replace(url);
                else save(url);
                onClose();
            }
        } catch (error) {
            tab?.close();
            if (isAbortError(error)) return;
            toast.error(error instanceof Error ? error.message : "Could not export the schematics");
        }
        setExporting(false);
    };

    return (
        <>
            <DialogHeader>
                <DialogTitle>Export Schematics</DialogTitle>
            </DialogHeader>
            <fieldset disabled={locked} className="grid gap-4">
                <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2">
                    <Choice label="Format" value={options.format} options={FORMATS} onChange={(format) => set({ format })} disabled={locked} />
                    <Choice label="Sheets" value={options.sheets} options={sheets} onChange={(value) => set({ sheets: value })} disabled={locked} />
                    <Choice label="Output" value={options.colours} options={COLOURS} onChange={(colours) => set({ colours })} disabled={locked} />
                    <Choice label="Theme" value={options.theme} options={THEMES} onChange={(theme) => set({ theme })} disabled={locked || blackAndWhite} />
                </div>
                <div className="grid gap-3">
                    <Check label="Frame and title block" checked={options.drawingSheet} onChange={(drawingSheet) => set({ drawingSheet })} />
                    {blackAndWhite || options.format === "dxf" ? null : (
                        <Check label="Background colour" checked={options.background} onChange={(background) => set({ background })} />
                    )}
                    {isPdf ? (
                        <>
                            <Check label="Property popups" checked={options.propertyPopups} onChange={(propertyPopups) => set({ propertyPopups })} />
                            <Check label="Links between sheets" checked={options.sheetLinks} onChange={(sheetLinks) => set({ sheetLinks })} />
                            <Check label="Metadata from AUTHOR and SUBJECT" checked={options.metadata} onChange={(metadata) => set({ metadata })} />
                        </>
                    ) : null}
                </div>
            </fieldset>
            <DialogFooter>
                <Button variant="outline" onClick={onClose}>Cancel</Button>
                {pdf ? (
                    <Button asChild>
                        <a href={pdf} target="_blank" rel="noreferrer" onClick={onClose}><ExternalLink />Open PDF</a>
                    </Button>
                ) : (
                    <Button onClick={() => void exportSheets()} disabled={exporting}>
                        {exporting ? <Loader2 className="animate-spin" /> : null}
                        {exporting ? "Preparing…" : "Export"}
                    </Button>
                )}
            </DialogFooter>
        </>
    );
}

/** The export button of the Schematic tab, with the dialog of the plot options. */
export function ExportSchematics(props: ExportProps) {
    const [open, setOpen] = useState(false);
    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <Button variant="ghost" size="icon-sm" aria-label="Export schematics" title="Export schematics" onClick={() => setOpen(true)}>
                <Printer />
            </Button>
            <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
                <ExportForm {...props} onClose={() => setOpen(false)} />
            </DialogContent>
        </Dialog>
    );
}
