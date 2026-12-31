import { useRef, type ChangeEvent } from "react";
import { ChevronDown, FileArchive, FolderOpen, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { filesFromInput } from "./local-files";
import { useLocalPreview } from "./local-preview-context";

/** Chooses what to preview. The page around it takes the drop. */
export function LocalFilePicker({ dragging, message }: { dragging: boolean; message: string | null }) {
    const { open } = useLocalPreview();
    const folder = useRef<HTMLInputElement>(null);
    const files = useRef<HTMLInputElement>(null);
    const choose = (event: ChangeEvent<HTMLInputElement>) => {
        // The list empties with the input, so it is read first.
        if (event.target.files?.length) open(filesFromInput(event.target.files));
        event.target.value = "";
    };
    return (
        <div className="flex h-full items-center justify-center overflow-y-auto p-6">
            <div className="w-full max-w-xl space-y-3">
                {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
                <div
                    className={cn(
                        "flex flex-col items-center gap-2 border border-dashed px-6 py-10 text-center transition-colors",
                        dragging ? "border-primary bg-primary/5" : "bg-muted/20",
                    )}
                >
                    <Upload className="h-8 w-8 text-muted-foreground" />
                    <p className="text-sm font-medium">{dragging ? "Drop to open" : "Drop a KiCad project here"}</p>
                    <p className="text-xs text-muted-foreground">A folder, a ZIP or KiCad files</p>
                    {/* `webkitdirectory` is not in React's types, but every browser has it. */}
                    <input ref={folder} type="file" className="sr-only" tabIndex={-1} aria-label="Project folder" onChange={choose} {...{ webkitdirectory: "" }} />
                    <input ref={files} type="file" className="sr-only" tabIndex={-1} aria-label="Project files" multiple accept=".zip,.kicad_pro,.kicad_sch,.kicad_pcb,.kicad_wks" onChange={choose} />
                    {/* A browser's window chooses files or a folder, never both. */}
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button variant="outline" size="sm" className="mt-1">Choose project<ChevronDown /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="center">
                            <DropdownMenuItem onSelect={() => files.current?.click()}><FileArchive />ZIP or KiCad files</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => folder.current?.click()}><FolderOpen />Folder</DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
                <p className="text-center text-xs text-muted-foreground">
                    Files stay in this browser. Only what you check or propose is sent.
                </p>
            </div>
        </div>
    );
}
