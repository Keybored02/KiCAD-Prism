import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Folder } from "lucide-react";

import { fileTypeIcon } from "@/components/file-type-icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { baseName, buildTree, findFiles, folderOf, foldersAround, inProject, type FileNode, type ProjectFile, type ProjectFiles } from "./file-tree";

/** A search on a large repository matches thousands of files. */
const MAX_FOUND = 200;

/** The rows of Documentation and Assets Portal, as buttons. */
const ROW = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

interface Selection {
    /** The path of the selected file or folder, from the folder that is listed. */
    selected: string | null;
    onSelect: (path: string, kind: "file" | "folder") => void;
}

function FileRow({ file, level, detail, selected, onSelect }: Selection & {
    file: ProjectFile;
    /** How many folders it is in, in the tree. */
    level?: number;
    detail?: string;
}) {
    const { Icon, color } = fileTypeIcon(file.path);
    const active = selected === file.path;
    return (
        <button
            type="button"
            aria-current={active || undefined}
            title={file.path}
            onClick={() => onSelect(file.path, "file")}
            className={cn(ROW, active ? "bg-accent text-accent-foreground" : "hover:bg-muted/60")}
            style={level === undefined ? undefined : { paddingLeft: `${level * 1.5 + 2}rem` }}
        >
            <Icon className={cn("size-4 shrink-0", color)} />
            <span className="min-w-0 flex-1">
                <span className="block truncate">{baseName(file.path)}</span>
                {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
            </span>
        </button>
    );
}

interface TreeProps extends Selection {
    nodes: FileNode[];
    level: number;
    open: ReadonlySet<string>;
    onFolder: (path: string) => void;
}

function Tree({ nodes, level, open, onFolder, ...row }: TreeProps) {
    return (
        <ul>
            {nodes.map((node) => {
                if (node.file) return <li key={node.path}><FileRow file={node.file} level={level} {...row} /></li>;
                const expanded = open.has(node.path);
                const active = row.selected === node.path;
                const Chevron = expanded ? ChevronDown : ChevronRight;
                return (
                    <li key={node.path}>
                        <button
                            type="button"
                            aria-expanded={expanded}
                            aria-current={active || undefined}
                            title={node.path}
                            onClick={() => onFolder(node.path)}
                            className={cn(ROW, active ? "bg-accent text-accent-foreground" : "hover:bg-muted/60")}
                            style={{ paddingLeft: `${level * 1.5 + 0.5}rem` }}
                        >
                            <Chevron className="size-4 shrink-0 text-muted-foreground" />
                            <Folder className="size-4 shrink-0 text-warning" />
                            <span className="min-w-0 flex-1 truncate">{node.name}</span>
                        </button>
                        {expanded && <Tree nodes={node.children} level={level + 1} open={open} onFolder={onFolder} {...row} />}
                    </li>
                );
            })}
        </ul>
    );
}

/** The project's files at a revision, as folders, or as a list of those a search finds. */
export function ProjectFileList({ listing, selected, onSelect }: Selection & { listing: ProjectFiles }) {
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set([
        ...(selected ? foldersAround(selected) : []),
        // Around the project, the way to it is open.
        ...foldersAround(inProject(listing.folder, listing.project_folder) ?? ""),
    ]));
    // A file chosen elsewhere, in a search or with "File history", is shown in its folder.
    const [shown, setShown] = useState(selected);
    if (shown !== selected) {
        setShown(selected);
        if (selected) setOpen(new Set([...open, ...foldersAround(selected)]));
    }
    const tree = useMemo(() => buildTree(listing.files), [listing]);
    const found = useMemo(() => query.trim() ? findFiles(listing.files, query) : null, [listing, query]);

    const chooseFolder = (path: string) => {
        const next = new Set(open);
        // The first click on a folder shows its commits, and opens it. The next ones close and open it.
        if (selected === path && open.has(path)) next.delete(path);
        else next.add(path);
        setOpen(next);
        onSelect(path, "folder");
    };

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
            <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Find a file"
                aria-label="Find a file"
            />
            <nav aria-label="Project files" className="themed-scrollbar min-h-0 flex-1 overflow-y-auto">
                {found ? (
                    <ul>
                        {found.slice(0, MAX_FOUND).map((file) => (
                            <li key={file.path}>
                                <FileRow file={file} detail={folderOf(file.path)} selected={selected} onSelect={onSelect} />
                            </li>
                        ))}
                    </ul>
                ) : (
                    <Tree nodes={tree} level={0} open={open} onFolder={chooseFolder} selected={selected} onSelect={onSelect} />
                )}
                {found?.length === 0 && <p className="p-2 text-sm text-muted-foreground">No files match</p>}
                {found && found.length > MAX_FOUND && (
                    <p className="p-2 text-xs text-muted-foreground">Showing {MAX_FOUND} of {found.length} files</p>
                )}
                {listing.files.length === 0 && (
                    <p className="p-2 text-sm text-muted-foreground">This folder is empty in this revision</p>
                )}
            </nav>
        </div>
    );
}
