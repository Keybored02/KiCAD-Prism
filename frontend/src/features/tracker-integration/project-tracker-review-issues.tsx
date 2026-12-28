import type { Dispatch, SetStateAction } from "react";

import { providerName } from "@/features/code-hosts/code-host-meta";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ReviewIssuesOption } from "@/types/trackers";

import type { TrackerSettingsDraft } from "./project-tracker-settings-model";

function summary({ mode, label }: ReviewIssuesOption): string {
    if (mode === "off") return "Not shown";
    return mode === "all" ? "All open issues" : `Open issues labelled ${label}`;
}

/** Whether Review also lists issues written directly on the code host. */
export function ProjectTrackerReviewIssues({ draft, setDraft, provider, isAdmin }: {
    draft: TrackerSettingsDraft;
    setDraft: Dispatch<SetStateAction<TrackerSettingsDraft | null>>;
    provider?: string;
    isAdmin: boolean;
}) {
    const { reviewIssues } = draft;
    if (!isAdmin) {
        return (
            <dl className="text-sm">
                <dt className="text-xs text-muted-foreground">Repository issues in Review</dt>
                <dd>{summary(reviewIssues)}</dd>
            </dl>
        );
    }
    const change = (part: Partial<ReviewIssuesOption>) => setDraft((prev) => (
        prev ? { ...prev, reviewIssues: { ...prev.reviewIssues, ...part } } : prev
    ));
    const host = providerName(provider ?? "github");
    return (
        <div className="space-y-3">
            <div className="flex items-start gap-2">
                <Checkbox
                    id="tracker-review-issues"
                    className="mt-0.5"
                    checked={reviewIssues.mode !== "off"}
                    aria-describedby="tracker-review-issues-access"
                    onCheckedChange={(checked) => change({ mode: checked === true ? "all" : "off" })}
                />
                <div className="space-y-1">
                    <Label htmlFor="tracker-review-issues" className="font-normal">Show repository issues in Review</Label>
                    <p id="tracker-review-issues-access" className="text-xs text-muted-foreground">
                        Prism reads them with its own account. If the repository is private, members of this project
                        will see issues that they may not be able to open on {host}.
                    </p>
                </div>
            </div>
            {reviewIssues.mode !== "off" && (
                <div className="grid gap-3 sm:grid-cols-2">
                    <Select value={reviewIssues.mode} onValueChange={(mode) => change({ mode: mode === "label" ? "label" : "all" })}>
                        <SelectTrigger className="w-full" aria-label="Which issues"><SelectValue /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">All open issues</SelectItem>
                            <SelectItem value="label">Open issues with a label</SelectItem>
                        </SelectContent>
                    </Select>
                    {reviewIssues.mode === "label" && (
                        <Input
                            aria-label="Label"
                            placeholder={`${draft.labels.boardPrefix}name`}
                            maxLength={255}
                            value={reviewIssues.label ?? ""}
                            onChange={(event) => change({ label: event.target.value })}
                        />
                    )}
                </div>
            )}
        </div>
    );
}
