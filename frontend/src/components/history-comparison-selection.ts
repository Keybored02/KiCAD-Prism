export interface RevisionRef {
    sha: string;
    label: string;
    kind: "commit" | "release";
    /** The project's folder in the commit, when it is known. */
    folder?: string | null;
    /** The file whose history it was chosen from, by its name in the commit. */
    path?: string;
}

/** Whether the project was in another folder in one of the two: Prism cannot compare those. */
export function movedBetween(base: RevisionRef | null, compare: RevisionRef | null): boolean {
    return base?.folder != null && compare?.folder != null && base.folder !== compare.folder;
}

/** Where a comparison starts: on the board or the sheet that is `path`, both from the top of the repository. */
export function comparisonPlace(path: string | undefined, folder: string | null | undefined): {
    diff?: "sch" | "pcb";
    documentPath?: string;
} {
    if (path?.endsWith(".kicad_pcb")) return { diff: "pcb" };
    if (!path?.endsWith(".kicad_sch")) return {};
    return { diff: "sch", documentPath: folder && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path };
}

/** The two versions of a document that the address compares, `?versions=<base>..<compare>`. */
export function readVersions(params: URLSearchParams): [base: string, compare: string] | null {
    const [base, compare] = (params.get("versions") ?? "").split("..");
    return base && compare ? [base, compare] : null;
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
