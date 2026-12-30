import { FileDialog } from "@/components/file-dialog";
import { projectFileContentUrl } from "@/components/project-files/file-tree";

import { usePaletteProject, type PaletteProjectOptions } from "./use-palette-project";

/** What the command palette offers in this project, and the document opened from it. */
export function PaletteProject<Section extends string>(options: PaletteProjectOptions<Section>) {
    const { reading, stopReading } = usePaletteProject(options);
    if (!reading || !options.projectId) return null;
    const { projectId } = options;
    return (
        <FileDialog
            key={reading.path}
            path={reading.path}
            fileUrl={(path) => projectFileContentUrl(projectId, reading, path)}
            onClose={stopReading}
        />
    );
}
