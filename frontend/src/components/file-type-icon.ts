import { CircuitBoard, Cpu, FileCode, FileText, Settings } from "lucide-react";

/** The icon and color of a file's type, so KiCad files stand out in a list of files. */
export function fileTypeIcon(filename: string): { Icon: typeof FileText; color: string } {
    if (filename.endsWith(".kicad_sch")) return { Icon: CircuitBoard, color: "text-primary" };
    if (filename.endsWith(".kicad_pcb")) return { Icon: Cpu, color: "text-success" };
    if (filename.endsWith(".kicad_pro")) return { Icon: Settings, color: "text-muted-foreground" };
    if (filename.endsWith(".kicad_sym") || filename.endsWith(".kicad_mod")) {
        return { Icon: FileCode, color: "text-primary" };
    }
    return { Icon: FileText, color: "text-muted-foreground" };
}
