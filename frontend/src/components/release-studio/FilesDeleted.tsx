import { FileX } from "lucide-react";

import { EmptyState } from "@/components/ui/empty-state";
import { formatDate } from "@/lib/format-date";

/** In place of a build's files or logs, once they were deleted to free space. */
export function FilesDeleted({ at, className }: { at: string; className?: string }) {
    return (
        <EmptyState icon={FileX} className={className} title={`The files of this build were deleted on ${formatDate(at)} to free space.`}>
            <p>Build the release again to get them.</p>
        </EmptyState>
    );
}
