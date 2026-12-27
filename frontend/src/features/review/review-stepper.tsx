import { ChevronLeft } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SEGMENT_GROUP } from "@/components/ui/studio-tabs";
import { cn } from "@/lib/utils";

import { useReviewRun } from "./review-run-context";

/** Back to the review list, and the threads before and after the open one. Nothing when none is open from it. */
export function ReviewStepper() {
    const run = useReviewRun();
    if (!run?.reviewing) return null;
    const { index, total, threads, hasMore, loadingMore } = run;
    return (
        <div role="group" aria-label="Review" className={cn(SEGMENT_GROUP, "shrink-0")}>
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={run.backToList} title="Back to the review list">
                <ChevronLeft />
                Review
            </Button>
            <span className="whitespace-nowrap px-1 text-xs tabular-nums text-muted-foreground" aria-live="polite">
                {index >= 0 ? `${index + 1} of ${total}` : total}
            </span>
            <Button variant="ghost" size="sm" className="h-7 text-xs" disabled={index <= 0} onClick={() => void run.step(-1)}>
                Previous
            </Button>
            <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                disabled={loadingMore || (index >= threads.length - 1 && !hasMore)}
                onClick={() => void run.step(1)}
            >
                Next
            </Button>
        </div>
    );
}
