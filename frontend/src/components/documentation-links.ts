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

/** `link` as a path from the folder of `documentPath`, without `.`, `..` where it can, `?` and `#`. */
function linkedFile(documentPath: string, link: string): string {
    let file = link.split(/[?#]/, 1)[0];
    try {
        file = decodeURIComponent(file);
    } catch {
        // A bare % in the name: it was never encoded.
    }
    const parts: string[] = [];
    const folder = file.startsWith("/") ? [] : documentPath.split("/").slice(0, -1);
    for (const part of [...folder, ...file.split("/")]) {
        if (part === ".." && parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop();
        else if (part && part !== ".") parts.push(part);
    }
    return `${file.startsWith("/") ? "/" : ""}${parts.join("/")}`;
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
    return documentationFileUrl(projectId, linkedFile(documentPath, src), commit);
}

/** The file a link of a document names, with the `/` it may begin with; undefined for a web address or a place in the page. */
export function documentationLinkPath(documentPath: string, href: string | undefined): string | undefined {
    if (!href || href.startsWith("#") || isAbsolute(href)) return undefined;
    return linkedFile(documentPath, href);
}

/** The address of a file of the project, from the project's folder. */
export function projectFileUrl(projectId: string, path: string, commit?: string | null): string {
    const url = `/api/projects/${projectId}/asset/${path.replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/")}`;
    return commit ? `${url}?commit=${encodeURIComponent(commit)}` : url;
}

/** The address of a file the README links to; undefined for anything that is not a file of the project. */
export function readmeLinkUrl(projectId: string, href: string | undefined, commit?: string | null): string | undefined {
    const path = documentationLinkPath("", href);
    if (!path || path.startsWith("../")) return undefined;
    return projectFileUrl(projectId, path, commit);
}

/** The address of a file at a commit. `path` starts from the top of the repository; `ref` is the revision whose history lists the commit. */
export function projectCommitFileUrl(projectId: string, commit: string, path: string, ref?: string | null): string {
    const query = new URLSearchParams({ path: path.replace(/^\/+/, "") });
    if (ref) query.set("ref", ref);
    return `/api/projects/${projectId}/commits/${commit}/file?${query}`;
}
