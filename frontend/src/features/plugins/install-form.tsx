import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { FileInput } from "@/components/ui/file-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { OptionSelect } from "@/components/ui/option-select";
import { SEGMENT_GROUP, segmentItem } from "@/components/ui/studio-tabs";
import { ApiHttpError } from "@/lib/api";

import { addPlugin, uploadPlugin } from "./api";
import { extrasOf } from "./status";

type From = "github" | "pypi" | "file";
const FROM: { value: From; label: string }[] = [
    { value: "github", label: "GitHub" }, { value: "pypi", label: "PyPI" }, { value: "file", label: "File" },
];
const NAME = {
    github: { label: "Repository", placeholder: "yaqwsx/KiKit", pattern: "[A-Za-z0-9\\-]+/[A-Za-z0-9._\\-]+" },
    pypi: { label: "Package", placeholder: "KiKit", pattern: "[A-Za-z0-9]([A-Za-z0-9._\\-]*[A-Za-z0-9])?" },
};

/** Install a plugin that isn't in a repository: from a GitHub release, from PyPI or from a file. */
export function InstallForm({ onInstalled, onCancel }: { onInstalled: () => void; onCancel: () => void }) {
    const id = useId();
    const [from, setFrom] = useState<From>("github");
    const [name, setName] = useState("");
    const [version, setVersion] = useState("");
    const [packages, setPackages] = useState("");
    const [upload, setUpload] = useState<File | null>(null);
    // Only a GitHub release with several files asks which one.
    const [files, setFiles] = useState<string[]>([]);
    const [file, setFile] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);

    // What was refused, or the files to choose from, belong to what was asked before.
    const startOver = () => {
        setFiles([]);
        setFile("");
        setError("");
    };
    const install = async () => {
        setBusy(true);
        setError("");
        try {
            if (from === "file") await uploadPlugin(upload as File);
            else if (from === "pypi") await addPlugin({ kind: "pypi", package: name.trim(), extras: extrasOf(packages) }, version.trim());
            else await addPlugin({ kind: "github", repository: name.trim(), file, extras: extrasOf(packages) }, version.trim());
            onInstalled();
        } catch (failure) {
            const choices = failure instanceof ApiHttpError && failure.code === "choose_file" ? failure.payload.files : null;
            if (Array.isArray(choices)) setFiles(choices.map(String));
            else setError(failure instanceof Error ? failure.message : "Could not install the plugin");
        } finally {
            setBusy(false);
        }
    };

    return (
        <form
            className="flex max-w-xl flex-col gap-4"
            onSubmit={(event) => {
                event.preventDefault();
                void install();
            }}
        >
            <div className={`${SEGMENT_GROUP} self-start`} role="group" aria-label="Install from">
                {FROM.map(({ value, label }) => (
                    <button
                        key={value} type="button" aria-pressed={from === value} className={segmentItem(from === value)}
                        onClick={() => { setFrom(value); setName(""); startOver(); }}
                    >
                        {label}
                    </button>
                ))}
            </div>
            {from === "file" ? (
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`${id}-file`}>File</Label>
                    <FileInput id={`${id}-file`} accept=".zip,.whl" value={upload} onValueChange={(next) => { setUpload(next); startOver(); }} />
                    <p className="text-xs text-muted-foreground">A plugin for KiCad&apos;s manager (.zip), or a Python package (.whl).</p>
                </div>
            ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor={`${id}-name`}>{NAME[from].label}</Label>
                        <Input
                            id={`${id}-name`} required value={name} placeholder={NAME[from].placeholder} pattern={NAME[from].pattern}
                            onChange={(event) => { setName(event.target.value); startOver(); }}
                        />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor={`${id}-version`}>Version</Label>
                        <Input
                            id={`${id}-version`} value={version} placeholder="Newest"
                            onChange={(event) => { setVersion(event.target.value); startOver(); }}
                        />
                    </div>
                    <div className="flex flex-col gap-1.5 sm:col-span-2">
                        <Label htmlFor={`${id}-packages`}>Extra packages</Label>
                        <Input id={`${id}-packages`} value={packages} placeholder="PcbDraw, numpy<3" onChange={(event) => setPackages(event.target.value)} />
                        <p className="text-xs text-muted-foreground">Others from PyPI that the plugin&apos;s documentation asks for.</p>
                    </div>
                </div>
            )}
            {files.length > 0 && (
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`${id}-asset`}>The release has several files</Label>
                    <OptionSelect
                        id={`${id}-asset`} value={file} placeholder="Choose one" options={files.map((one) => ({ value: one, label: one }))}
                        onChange={setFile}
                    />
                </div>
            )}
            <p className="text-sm text-muted-foreground">
                Prism doesn&apos;t check what a plugin does. It runs without a network and sees only the project of the workflow.
            </p>
            {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
            <div className="flex gap-2">
                <Button type="submit" disabled={busy || (from === "file" && !upload) || (files.length > 0 && !file)}>Install</Button>
                <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
            </div>
        </form>
    );
}
