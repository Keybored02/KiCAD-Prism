/** Whether `src` names something outside the repository: `https:`, `data:`, `//host`. */
function isAbsolute(src: string): boolean {
    return /^([a-z][a-z\d+.-]*:|\/\/)/i.test(src);
}

/**
 * The address of one documentation file. `path` starts from the documentation
 * folder, or from the repository when it begins with `/`; the server knows which folder that is, at any commit.
 */
export function documentationFileUrl(projectId: string, path: string, commit?: string | null): string {
    const query = new URLSearchParams({ path });
    if (commit) query.set("commit", commit);
    return `/api/projects/${projectId}/docs/file?${query}`;
}

/**
 * The address of an image named in a document. As on Git hosts, it is relative
 * to the document, or to the repository when it begins with `/`.
 */
export function documentationImageUrl(
    projectId: string,
    documentPath: string,
    src: string | undefined,
    commit?: string | null,
): string | undefined {
    if (!src || isAbsolute(src)) return src;
    let file = src.split(/[?#]/, 1)[0];
    try {
        file = decodeURIComponent(file);
    } catch {
        // A bare % in the name: it was never encoded.
    }
    if (file.startsWith("/")) return documentationFileUrl(projectId, file, commit);
    const folder = documentPath.split("/").slice(0, -1);
    return documentationFileUrl(projectId, [...folder, file].join("/"), commit);
}
