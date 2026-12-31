import { useState } from "react";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { impedanceTemplateUrl } from "@/components/release-studio/api";
import type { IpcOption, ReleaseManufacturing, VendorProfile } from "@/components/release-studio/types";

import { stackupUrl, type RecipeChoices } from "./api";
import { impedanceText } from "./summary";

const OTHER = "other";

const FALLBACK_IPC = {
    manufacturing: [
        { value: "IPC-6012 Class 1", label: "IPC-6012 Class 1 — General Electronic Products" },
        { value: "IPC-6012 Class 2", label: "IPC-6012 Class 2 — Dedicated Service Electronic Products" },
        { value: "IPC-6012 Class 3", label: "IPC-6012 Class 3 — High Performance / Harsh Environment" },
        { value: "IPC-6013 Class 1", label: "IPC-6013 Class 1 — Flexible Printed Boards" },
        { value: "IPC-6013 Class 2", label: "IPC-6013 Class 2 — Flexible Printed Boards" },
        { value: "IPC-6013 Class 3", label: "IPC-6013 Class 3 — Flexible Printed Boards" },
        { value: OTHER, label: "Other" },
    ],
    assembly: [
        { value: "IPC-A-610 Class 1", label: "IPC-A-610 Class 1 — General Electronic Products" },
        { value: "IPC-A-610 Class 2", label: "IPC-A-610 Class 2 — Dedicated Service Electronic Products" },
        { value: "IPC-A-610 Class 3", label: "IPC-A-610 Class 3 — High Performance / Harsh Environment" },
        { value: "J-STD-001 Class 1", label: "J-STD-001 Class 1 — Soldering process" },
        { value: "J-STD-001 Class 2", label: "J-STD-001 Class 2 — Soldering process" },
        { value: "J-STD-001 Class 3", label: "J-STD-001 Class 3 — Soldering process" },
        { value: OTHER, label: "Other" },
    ],
    solder_mask_colour: [
        { value: "Green", label: "Green" },
        { value: "Matte Green", label: "Matte Green" },
        { value: "Black", label: "Black" },
        { value: "Matte Black", label: "Matte Black" },
        { value: "White", label: "White" },
        { value: "Red", label: "Red" },
        { value: "Blue", label: "Blue" },
        { value: "Purple", label: "Purple" },
        { value: "Yellow", label: "Yellow" },
        { value: OTHER, label: "Other" },
    ],
    silkscreen_colour: [
        { value: "White", label: "White" },
        { value: "Black", label: "Black" },
        { value: "Yellow", label: "Yellow" },
        { value: OTHER, label: "Other" },
    ],
    via_treatment: [
        { value: "Tented", label: "Tented" },
        { value: "Untented", label: "Untented" },
        { value: "Plugged", label: "Plugged" },
        { value: "Filled", label: "Filled" },
        { value: "Filled and capped", label: "Filled and capped" },
        { value: OTHER, label: "Other" },
    ],
};

/** The callouts of the drawings, the manufacturers and the files that come with them. */
export function ManufacturingFields({ projectId, manufacturing, choices, disabled, impedanceCsv, stackupName, stackupSaved, onChange, onImpedanceCsv, onStackup }: {
    projectId: string;
    manufacturing: ReleaseManufacturing;
    choices: RecipeChoices;
    disabled: boolean;
    impedanceCsv: string;
    stackupName: string;
    /** Whether that PDF is the saved one, which can be opened. */
    stackupSaved: boolean;
    onChange: (next: ReleaseManufacturing) => void;
    onImpedanceCsv: (value: string) => void;
    onStackup: (file: File | null) => void;
}) {
    const { ipc, profiles } = choices;
    const select = (label: string, options: IpcOption[] | undefined, field: Exclude<keyof ReleaseManufacturing, "vendors">, words: { placeholder?: string; otherPlaceholder?: string } = {}) => (
        <IpcSelect
            label={label}
            options={options?.length ? options : FALLBACK_IPC[OPTIONS_OF[field]]}
            value={manufacturing[field]}
            onChange={(value) => onChange({ ...manufacturing, [field]: value })}
            disabled={disabled}
            {...words}
        />
    );
    return (
        <section aria-label="Manufacturing and assembly" className="space-y-5">
            <Heading level="group">Manufacturing and assembly</Heading>
            <div className="grid gap-3 sm:grid-cols-2">
                {select("Manufacturing IPC class", ipc.manufacturing, "manufacturing_ipc_class")}
                {select("Assembly IPC class", ipc.assembly, "assembly_ipc_class")}
                {select("Solder mask colour", ipc.solder_mask_colour, "solder_mask_colour", { placeholder: "Select a colour", otherPlaceholder: "Other colour" })}
                {select("Silkscreen colour", ipc.silkscreen_colour, "silkscreen_colour", { placeholder: "Select a colour", otherPlaceholder: "Other colour" })}
                {select("Via treatment", ipc.via_treatment, "via_treatment", { placeholder: "Select a treatment", otherPlaceholder: "Other treatment" })}
            </div>
            {profiles.length > 0 && (
                <VendorPacks profiles={profiles} chosen={manufacturing.vendors} disabled={disabled} onChange={(vendors) => onChange({ ...manufacturing, vendors })} />
            )}
            <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                    <Label htmlFor="rs-stackup-pdf">Layer stackup PDF</Label>
                    <FileBrowse
                        id="rs-stackup-pdf"
                        label="Layer stackup PDF"
                        accept="application/pdf"
                        disabled={disabled}
                        fileName={stackupName}
                        href={stackupSaved ? stackupUrl(projectId) : undefined}
                        onFile={onStackup}
                    />
                </div>
                <div className="space-y-2">
                    <Label htmlFor="rs-impedance-csv">Controlled impedance CSV</Label>
                    <FileBrowse
                        id="rs-impedance-csv"
                        label="Controlled impedance CSV"
                        accept=".csv,text/csv"
                        disabled={disabled}
                        fileName={impedanceText(impedanceCsv)}
                        onFile={(file) => {
                            if (!file) onImpedanceCsv("");
                            else void file.text().then(onImpedanceCsv);
                        }}
                    />
                    <a className="text-xs underline" href={impedanceTemplateUrl(projectId)}>
                        Download blank CSV template
                    </a>
                </div>
            </div>
        </section>
    );
}

const OPTIONS_OF = {
    manufacturing_ipc_class: "manufacturing",
    assembly_ipc_class: "assembly",
    solder_mask_colour: "solder_mask_colour",
    silkscreen_colour: "silkscreen_colour",
    via_treatment: "via_treatment",
} as const;

function VendorPacks({ profiles, chosen, disabled, onChange }: {
    profiles: VendorProfile[];
    chosen: string[];
    disabled: boolean;
    onChange: (vendors: string[]) => void;
}) {
    const wanted = new Set(chosen);
    return (
        <div className="space-y-2">
            <Label asChild><span>Manufacturer packs</span></Label>
            <div className="flex flex-wrap gap-2">
                {profiles.map(({ id, title }) => {
                    const active = wanted.has(id);
                    return (
                        <Button
                            key={id}
                            type="button"
                            size="xs"
                            variant={active ? "secondary" : "outline"}
                            aria-pressed={active}
                            disabled={disabled}
                            onClick={() => onChange(active ? chosen.filter((other) => other !== id) : [...chosen, id])}
                            className={cn(active && "text-primary")}
                        >
                            {title || id}
                        </Button>
                    );
                })}
            </div>
        </div>
    );
}

function IpcSelect({
    label,
    options,
    value,
    onChange,
    disabled,
    placeholder = "Select a class",
    otherPlaceholder = "Other standard",
}: {
    label: string;
    options: IpcOption[];
    value: string;
    onChange: (value: string) => void;
    disabled?: boolean;
    placeholder?: string;
    otherPlaceholder?: string;
}) {
    const known = new Set(options.flatMap((item) => (item.value !== OTHER ? [item.value] : [])));
    const isOther = Boolean(value) && !known.has(value);
    const [custom, setCustom] = useState(isOther && value !== OTHER ? value : "");
    // Choosing Other is a statement about the *control*, not yet a value. It
    // used to be stored as the literal string "other", which then travelled
    // through the configuration snapshot and printed on the drawing's title
    // block as "VIA TREATMENT: other". Track the mode here and let the field
    // stay empty until the user actually types the standard they mean.
    const [otherMode, setOtherMode] = useState(isOther);
    const selected = otherMode ? OTHER : !value ? undefined : isOther ? OTHER : value;
    const id = `rs-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    return (
        <div className="space-y-2">
            <Label htmlFor={id}>{label}</Label>
            <Select
                value={selected}
                disabled={disabled}
                onValueChange={(next) => {
                    if (next === OTHER) {
                        setOtherMode(true);
                        onChange(custom.trim());
                    } else {
                        setOtherMode(false);
                        onChange(next);
                    }
                }}
            >
                <SelectTrigger id={id} className="w-full">
                    <SelectValue placeholder={placeholder} />
                </SelectTrigger>
                <SelectContent>
                    {options.map((item) => (
                        <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
                    ))}
                </SelectContent>
            </Select>
            {selected === OTHER && (
                <>
                    <Input
                        value={custom}
                        placeholder={otherPlaceholder}
                        aria-label={`${label} other`}
                        disabled={disabled}
                        onChange={(event) => {
                            setCustom(event.target.value);
                            onChange(event.target.value);
                        }}
                    />
                </>
            )}
        </div>
    );
}

function FileBrowse({
    id,
    label,
    accept,
    disabled,
    fileName,
    href,
    onFile,
}: {
    id: string;
    label: string;
    accept?: string;
    disabled?: boolean;
    fileName?: string;
    /** Where the file can be opened. */
    href?: string;
    onFile: (file: File | null) => void;
}) {
    return (
        <div className="flex min-w-0 items-center gap-2">
            <input
                id={id}
                type="file"
                accept={accept}
                disabled={disabled}
                className="sr-only"
                onChange={(event) => {
                    onFile(event.target.files?.[0] ?? null);
                    event.currentTarget.value = "";
                }}
            />
            <Button
                type="button"
                variant="outline"
                disabled={disabled}
                aria-label={`Browse ${label}`}
                onClick={() => document.getElementById(id)?.click()}
            >
                Browse
            </Button>
            {href && fileName ? (
                <a href={href} className="min-w-0 truncate text-xs underline">{fileName}</a>
            ) : (
                <span className="min-w-0 truncate text-xs leading-none text-muted-foreground">{fileName || "No file selected."}</span>
            )}
            {fileName && !disabled && (
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${label}`} title="Remove" onClick={() => onFile(null)}>
                    <X />
                </Button>
            )}
        </div>
    );
}
