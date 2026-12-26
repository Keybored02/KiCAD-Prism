export interface RevisionRef {
    sha: string;
    label: string;
    kind: "commit" | "release";
    /** The project's folder in the commit, when it is known. */
    folder?: string | null;
}

/** Whether the project was in another folder in one of the two: Prism cannot compare those. */
export function movedBetween(base: RevisionRef | null, compare: RevisionRef | null): boolean {
    return base?.folder != null && compare?.folder != null && base.folder !== compare.folder;
}

export function selectRevisionSlot(
    base: RevisionRef | null,
    compare: RevisionRef | null,
    slot: "base" | "compare",
    revision: RevisionRef,
): { base: RevisionRef | null; compare: RevisionRef | null } {
    if (slot === "base") {
        return compare?.sha === revision.sha
            ? { base, compare }
            : { base: revision, compare };
    }
    return base?.sha === revision.sha
        ? { base, compare }
        : { base, compare: revision };
}
