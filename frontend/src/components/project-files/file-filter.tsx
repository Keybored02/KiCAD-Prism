import { useSearchParams } from "react-router-dom";

import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";

/** A release or a commit with a name to show. */
export interface NamedRevision {
    sha: string;
    label: string;
}

/** The name of a revision: its release, the message it was chosen by, or its short hash. */
export function revisionLabel(revisions: NamedRevision[], sha: string): string {
    return revisions.find((revision) => revision.sha === sha)?.label ?? sha.slice(0, 7);
}

/** The revisions with one entry for each commit: tags on the same one are named together. */
export function byCommit(revisions: NamedRevision[]): NamedRevision[] {
    const labels = new Map<string, string[]>();
    for (const { sha, label } of revisions) labels.set(sha, [...(labels.get(sha) ?? []), label]);
    return [...labels].map(([sha, names]) => ({ sha, label: names.join(", ") }));
}

/** Which files to list: all, those that changed since a revision (?since=), or those that were deleted (?deleted=1). */
export function FileFilter({ revisions }: {
    /** One for each commit. */
    revisions: NamedRevision[];
}) {
    const [params, setParams] = useSearchParams();
    const since = params.get("since");
    const deleted = !since && params.has("deleted");
    const choose = (value: string) => setParams((current) => {
        const next = new URLSearchParams(current);
        next.delete("since");
        next.delete("deleted");
        if (value === "deleted") next.set("deleted", "1");
        else if (value !== "all") next.set("since", value);
        return next;
    }, { replace: true });
    const options = since && !revisions.some((revision) => revision.sha === since)
        ? [{ sha: since, label: revisionLabel(revisions, since) }, ...revisions]
        : revisions;
    let label = "All files";
    if (since) label = `Changed since ${revisionLabel(revisions, since)}`;
    else if (deleted) label = "Deleted files";
    return (
        <Select value={since ?? (deleted ? "deleted" : "all")} onValueChange={choose}>
            <SelectTrigger size="sm" className="w-full" aria-label="Files to show">
                <SelectValue><span className="truncate">{label}</span></SelectValue>
            </SelectTrigger>
            <SelectContent>
                <SelectItem value="all">All files</SelectItem>
                <SelectItem value="deleted">Deleted files</SelectItem>
                {options.length > 0 && (
                    <SelectGroup>
                        <SelectLabel>Changed since</SelectLabel>
                        {options.map(({ sha, label: name }) => <SelectItem key={sha} value={sha}>{name}</SelectItem>)}
                    </SelectGroup>
                )}
            </SelectContent>
        </Select>
    );
}
