import { useEffect, useRef, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { RadioGroup } from "@/components/ui/radio-group";
import { RadioOption } from "@/components/ui/radio-option";
import { fetchChecked } from "@/lib/api";
import { isAbortError } from "@/lib/jobs";
import { saveResponse } from "@/lib/save-response";

const CONTENTS = [
    { value: "design", label: "Design only", description: "Project, schematics, board and rules." },
    { value: "libraries", label: "Design and libraries", description: "Also the symbol and footprint libraries it uses." },
    { value: "models", label: "With 3D models", description: "Also the 3D models on the board. The file can be large." },
];

/** The project's KiCad files at the commit the page shows, as a zip. */
export function DownloadProjectDialog({ projectId, commit, open, onOpenChange }: {
    projectId: string;
    commit: string | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    const [contents, setContents] = useState("libraries");
    const [preparing, setPreparing] = useState(false);
    const request = useRef<AbortController | null>(null);
    useEffect(() => () => request.current?.abort(), []);

    const download = async () => {
        const controller = new AbortController();
        request.current = controller;
        setPreparing(true);
        const query = new URLSearchParams({ contents, ...(commit ? { commit } : {}) });
        try {
            const response = await fetchChecked(
                `/api/projects/${encodeURIComponent(projectId)}/package.zip?${query}`,
                { signal: controller.signal },
                "Could not download the project",
            );
            await saveResponse(response, "project.zip");
            onOpenChange(false);
        } catch (error) {
            if (isAbortError(error)) return;
            toast.error(error instanceof Error ? error.message : "Could not download the project");
            setPreparing(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>Download Project</DialogTitle>
                    <DialogDescription>
                        A zip that opens in KiCad
                        {commit ? <>, at commit <span className="font-mono">{commit.slice(0, 7)}</span></> : null}.
                        {" "}PACK.txt in it lists anything left out.
                    </DialogDescription>
                </DialogHeader>
                <RadioGroup aria-label="Contents" value={contents} onValueChange={setContents} disabled={preparing}>
                    {CONTENTS.map((option) => (
                        <RadioOption key={option.value} {...option} selected={contents === option.value} />
                    ))}
                </RadioGroup>
                <DialogFooter>
                    <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
                    <Button onClick={() => void download()} disabled={preparing}>
                        {preparing ? <Loader2 className="animate-spin" /> : <Download />}
                        {preparing ? "Preparing…" : "Download"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
