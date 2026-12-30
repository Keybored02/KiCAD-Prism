import { Loader2 } from "lucide-react";

import { DesignDataPending } from "@/components/design-data-state";
import { DesignDataPendingError } from "@/lib/api";

import { kicadVersionLabels } from "./kicad-version-labels";
import { useKicadVersions } from "@/hooks/use-kicad-versions";

/** The KiCad version that saved the PCB and the schematic at the revision on screen (issue #1426). */
export function KicadVersions({ projectId, commit }: { projectId: string; commit: string | null }) {
    const read = useKicadVersions(projectId, commit);

    if (read.data) {
        return kicadVersionLabels(read.data).map((label) => <span key={label}>{label}</span>);
    }
    if (read.fetching || !read.error) {
        return <Loader2 className="h-3.5 w-3.5 animate-spin" role="status" aria-label="Loading KiCad version" />;
    }
    if (read.error instanceof DesignDataPendingError) {
        return <DesignDataPending onRetry={() => void read.refresh()} />;
    }
    return (
        <span className="flex items-center gap-2">
            KiCad version unavailable
            <button
                type="button"
                onClick={() => void read.refresh()}
                className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-muted"
            >
                Retry
            </button>
        </span>
    );
}
