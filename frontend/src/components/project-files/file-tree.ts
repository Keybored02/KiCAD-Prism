import type { FileStatus } from "@/components/file-status-icon";

/** One file of the project at a revision, as the project files API lists it. */
export interface ProjectFile {
    /** From the folder that is listed. */
    path: string;
    kind: "file" | "link" | "submodule";
    size: number | null;
    /** The last commit that changed it. */
    commit: string | null;
    /** Whether the server can read it. */
    available: boolean;
    /** A schematic the project's design does not use, so the Visualizers cannot show it. */
    outside_design?: boolean;
    /** What happened to it, in a list of changed or deleted files. */
    change?: FileStatus;
    /** The name a renamed file had, from the top of the repository. */
    earlierPath?: string | null;
}

export interface ProjectFiles {
    resolved_commit: string;
    /** The folder of the repository that is listed: the project's, or one around it. "" for the top. */
    folder: string;
    /** The project's folder in the repository, "" for the top. */
    project_folder: string;
    files: ProjectFile[];
    commits: { hash: string; author: string; date: string; message: string }[];
}

/** What is different since an earlier revision. The paths start from the top of the repository. */
export interface ProjectFileChanges {
    since: string;
    /** The project's folder at that revision. */
    since_project_folder: string;
    files: { path: string; change: FileStatus; earlier_path: string | null }[];
}

/** The files that are not there any more, from the top of the repository. */
export interface DeletedProjectFiles {
    files: string[];
}

export interface FileNode {
    name: string;
    /** From the folder that is listed. */
    path: string;
    /** Missing for a folder. */
    file?: ProjectFile;
    children: FileNode[];
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function sortNodes(nodes: FileNode[]): FileNode[] {
    for (const node of nodes) sortNodes(node.children);
    return nodes.sort((a, b) => Number(Boolean(a.file)) - Number(Boolean(b.file)) || byName.compare(a.name, b.name));
}

/** The folders and files, folders first. */
export function buildTree(files: ProjectFile[]): FileNode[] {
    const root: FileNode[] = [];
    const folders = new Map<string, FileNode>();
    const childrenOf = (path: string): FileNode[] => {
        if (!path) return root;
        let folder = folders.get(path);
        if (!folder) {
            folder = { name: baseName(path), path, children: [] };
            folders.set(path, folder);
            childrenOf(folderOf(path)).push(folder);
        }
        return folder.children;
    };
    for (const file of files) {
        childrenOf(folderOf(file.path)).push({ name: baseName(file.path), path: file.path, file, children: [] });
    }
    return sortNodes(root);
}

export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** The folders around `path`, from the outermost. */
export function foldersAround(path: string): string[] {
    const parts = path.split("/").slice(0, -1);
    return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

/** Files whose name has every word of `query`, then those that have them in the folder. */
export function findFiles(files: ProjectFile[], query: string): ProjectFile[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const has = (text: string) => words.every((word) => text.toLowerCase().includes(word));
    const found = files.filter((file) => has(file.path));
    const named = new Set(found.filter((file) => has(baseName(file.path))));
    return [...named, ...found.filter((file) => !named.has(file))];
}

/** A path from a folder as one from the top of the repository, and back. */
export const inRepository = (folder: string, path: string) => folder ? `${folder}/${path}` : path;
export function inProject(folder: string, path: string): string | null {
    if (!folder) return path;
    return path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : null;
}

/** A path of the repository as the lists have it: from the folder that is listed, or with a `/` when it is outside. */
export const inList = (listing: ProjectFiles, path: string) => inProject(listing.folder, path) ?? `/${path}`;
export const fromList = (listing: ProjectFiles, path: string) =>
    path.startsWith("/") ? path.slice(1) : inRepository(listing.folder, path);

/** The rows for the files that changed, or were deleted. One that is gone has no content here. */
export function filteredFiles(listing: ProjectFiles, answer: ProjectFileChanges | DeletedProjectFiles): ProjectFile[] {
    const here = new Map(listing.files.map((file) => [file.path, file]));
    const row = (path: string, change: FileStatus, earlierPath: string | null): ProjectFile => {
        const listed = inList(listing, path);
        const file = here.get(listed) ?? { path: listed, kind: "file", size: null, commit: null, available: false };
        return { ...file, change, earlierPath };
    };
    if ("since" in answer) return answer.files.map((file) => row(file.path, file.change, file.earlier_path));
    return answer.files.map((path) => row(path, "removed", null));
}

/** The file of a repository path, when the listing has it. */
export function listedFile(listing: ProjectFiles | null, path: string): ProjectFile | undefined {
    return listing?.files.find((file) => inRepository(listing.folder, file.path) === path);
}

/** The project file, from the top of the repository; null when the folder has none, or more than one. */
export function projectFileOf(listing: ProjectFiles): string | null {
    const ownFolder = inProject(listing.folder, listing.project_folder) ?? "";
    const projects = listing.files.filter((file) => folderOf(file.path) === ownFolder && /\.kicad_pro$/i.test(file.path));
    return projects.length === 1 ? inRepository(listing.folder, projects[0].path) : null;
}

/** What names a listing: the revision, and the folder it starts from. */
export type ProjectFilesPlace = Pick<ProjectFiles, "folder" | "project_folder" | "resolved_commit">;

/** The address of a file. `path` starts from the folder that is listed, or from the repository when it begins with `/`. */
export function projectFileContentUrl(projectId: string, listing: ProjectFilesPlace, path: string): string {
    const own = path.startsWith("/") ? inProject(listing.folder, path.slice(1)) ?? path : path;
    const query = new URLSearchParams({ path: own, commit: listing.resolved_commit });
    if (listing.folder !== listing.project_folder) query.set("folder", listing.folder);
    return `/api/projects/${projectId}/project-files/content?${query}`;
}
