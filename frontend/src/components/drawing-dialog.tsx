import type { ReactNode } from "react";
import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { startBrowserDownload } from "@/lib/browser-download";

interface DrawingDialogProps {
    name: string;
    url: string;
    onClose: () => void;
    children: ReactNode;
}

/** The window a drawing opens in, as large as the page allows. */
export function DrawingDialog({ name, url, onClose, children }: DrawingDialogProps) {
    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            {/* Placed by its edges, and without the zoom as it opens: a transform puts a canvas between two pixels and blurs it. */}
            <DialogContent
                className="inset-x-0 inset-y-6 mx-auto flex max-w-6xl translate-x-0 translate-y-0 flex-col !animate-none sm:inset-y-16"
                aria-describedby={undefined}
            >
                <DialogHeader className="flex-row items-center justify-between gap-4 space-y-0 pr-8 text-left">
                    <DialogTitle className="min-w-0 truncate">{name}</DialogTitle>
                    <Button size="sm" variant="outline" onClick={() => startBrowserDownload(url, name)}>
                        <Download />
                        Download
                    </Button>
                </DialogHeader>
                {children}
            </DialogContent>
        </Dialog>
    );
}
