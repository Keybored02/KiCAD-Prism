import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SEGMENT_GROUP } from "@/components/ui/studio-tabs";
import { cn } from "@/lib/utils";

import { useReviewRun } from "./review-run-context";

/** The threads before and after the open one in the review list. Nothing when none is open from it. */
export function ReviewStepper() {
    const run = useReviewRun();
    if (!run?.reviewing) return null;
    const { index, total, threads, hasMore, loadingMore } = run;
    return (
        <div role="group" aria-label="Review" className={cn(SEGMENT_GROUP, "shrink-0")}>
            <Button
                variant="ghost"
                size="icon"
                className="size-7"
                disabled={index <= 0}
                aria-label="Previous comment"
                title="Previous comment"
                onClick={() => void run.step(-1)}
            >
                <ChevronLeft />
            </Button>
            <span className="whitespace-nowrap px-1 text-xs tabular-nums text-muted-foreground" title="Place in the review list" aria-live="polite">
                {index >= 0 ? `${index + 1} of ${total}` : total}
            </span>
            <Button
                variant="ghost"
                size="icon"
                className="size-7"
                disabled={loadingMore || (index >= threads.length - 1 && !hasMore)}
                aria-label="Next comment"
                title="Next comment"
                onClick={() => void run.step(1)}
            >
                <ChevronRight />
            </Button>
        </div>
    );
}
