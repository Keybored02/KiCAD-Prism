import { listZip } from "@/lib/archive";

/** A file on this computer, or in a ZIP on it. It is read in the page and never sent. */
export interface LocalFile {
    /** From the top of what was opened. */
    path: string;
    size: number;
    read: () => Promise<Blob>;
}

/** What was opened together. */
export interface LocalFiles {
    /** The folder or file it came from. */
    name: string;
    files: LocalFile[];
}

export const MAX_FILES = 20_000;
export const MAX_ZIP_FILE_BYTES = 512 * 1024 * 1024;

const isZip = (path: string) => /\.zip$/i.test(path);

/** Git's own folder and other hidden ones, what macOS adds to a ZIP, and KiCad's unsaved copies. */
const isHidden = (path: string) =>
    path.split("/").some((part) => part.startsWith(".") || part === "__MACOSX" || part.startsWith("_autosave-"));

interface Found {
    path: string;
    file: File;
}

function tooMany(): Error {
    return new Error(`There are more than ${MAX_FILES.toLocaleString()} files here. Open the project's own folder.`);
}

const fileOf = (entry: FileSystemFileEntry) => new Promise<File>((resolve, reject) => entry.file(resolve, reject));

/** A folder gives its entries a part at a time, and an empty part at the end. */
async function entriesIn(folder: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
    const reader = folder.createReader();
    const all: FileSystemEntry[] = [];
    for (;;) {
        // react-doctor-disable-next-line async-await-in-loop - each part can only be asked for after the one before
        const part = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (part.length === 0) return all;
        all.push(...part);
    }
}

async function walk(entries: FileSystemEntry[]): Promise<Found[]> {
    const found: Found[] = [];
    let level = entries;
    while (level.length > 0) {
        const shown = level.filter((entry) => !isHidden(entry.name));
        const files = shown.filter((entry) => entry.isFile) as FileSystemFileEntry[];
        const folders = shown.filter((entry) => entry.isDirectory) as FileSystemDirectoryEntry[];
        if (found.length + files.length > MAX_FILES) throw tooMany();
        // react-doctor-disable-next-line async-await-in-loop - level by level, so that the limit stops it early
        const read = await Promise.all(files.map(async (entry) => ({ path: entry.fullPath.replace(/^\//, ""), file: await fileOf(entry) })));
        found.push(...read);
        level = (await Promise.all(folders.map(entriesIn))).flat();
    }
    return found;
}

async function filesInZip(file: File): Promise<LocalFile[]> {
    if (file.size > MAX_ZIP_FILE_BYTES) throw new Error("This ZIP is larger than 512 MB. Open its folder instead.");
    const entries = listZip(new Uint8Array(await file.arrayBuffer()), MAX_FILES);
    return entries.map((entry) => ({
        path: entry.name.replace(/\\/g, "/").replace(/^\/+/, ""),
        size: entry.size,
        read: async () => new Blob([await entry.read()]),
    }));
}

/** Opens the ZIPs that were chosen themselves. A ZIP inside a folder, such as KiCad's backups, stays a file. */
async function open(found: Found[]): Promise<LocalFiles> {
    if (found.length > MAX_FILES) throw tooMany();
    const zips: Found[] = [];
    const loose: LocalFile[] = [];
    for (const entry of found) {
        if (isZip(entry.path) && !entry.path.includes("/")) zips.push(entry);
        else loose.push({ path: entry.path, size: entry.file.size, read: async () => entry.file });
    }
    const several = found.length > 1;
    const unpacked = await Promise.all(zips.map(async ({ path, file }) =>
        (await filesInZip(file)).map((entry) => (several ? { ...entry, path: `${path}/${entry.path}` } : entry))));
    const files = [...loose, ...unpacked.flat()].filter(({ path }) => !isHidden(path));
    if (files.length > MAX_FILES) throw tooMany();
    if (files.length === 0) throw new Error("There are no files here.");
    const folders = new Set(found.map(({ path }) => path.split("/")[0]));
    return { name: folders.size === 1 ? [...folders][0] : `${files.length.toLocaleString()} files`, files };
}

/** The files and folders dropped on the page. It takes them before it first waits: the browser empties the drop after that. */
export function filesFromDrop(transfer: DataTransfer): Promise<LocalFiles> {
    const entries: FileSystemEntry[] = [];
    const single: Found[] = [];
    for (const item of transfer.items) {
        const entry = item.webkitGetAsEntry();
        // Another program, such as a mail client, can give a file that is not in a folder.
        const file = entry ? null : item.getAsFile();
        if (entry) entries.push(entry);
        else if (file) single.push({ path: file.name, file });
    }
    return walk(entries).then((found) => open([...found, ...single]));
}

/** The files, or the folder, chosen with a file input. */
export function filesFromInput(chosen: FileList): Promise<LocalFiles> {
    const found = [...chosen].map((file) => ({ path: file.webkitRelativePath || file.name, file }));
    return open(found.filter(({ path }) => !isHidden(path)));
}
