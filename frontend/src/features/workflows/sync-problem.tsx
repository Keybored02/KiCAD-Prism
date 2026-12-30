import { TriangleAlert } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { PrismJobStatus } from "@/lib/jobs";

/** Why a completed run left its files off the remote. The job itself reports this only as a warning. */
export function SyncProblemAlert({ job }: { job: PrismJobStatus | null }) {
    const result = job?.result_metadata as { generated_commit?: string; warnings?: string[] } | undefined;
    if (job?.status !== "completed" || !result?.warnings?.length) return null;
    const commit = result.generated_commit ?? "";
    return (
        <Alert variant="warning">
            <TriangleAlert />
            <AlertTitle>{commit ? "The generated files were not pushed" : "The generated files were not committed"}</AlertTitle>
            <AlertDescription>
                <p>
                    {commit
                        ? `They are in commit ${commit.substring(0, 7)}, only in Prism's copy of the repository.`
                        : "They are only in Prism's copy of the repository."}
                </p>
                <p className="whitespace-pre-wrap break-all font-mono">{result.warnings.join("\n").replace(/^Git sync warning: /gm, "")}</p>
            </AlertDescription>
        </Alert>
    );
}
