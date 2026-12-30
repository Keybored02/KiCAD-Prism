export interface FileItem {
    name: string;
    path: string;
    size: number;
    modified_date: string;
    type: string;
    is_dir: boolean;
}

export interface TreeNode {
    name: string;
    path: string;
    isDir: boolean;
    size: number;
    type: string;
    children: TreeNode[];
}

/** `512 B`, `12 KB`, `1.4 MB`. Nothing for an unknown size. */
export function formatBytes(bytes: number | null | undefined): string {
    if (bytes === null || bytes === undefined) return "";
    if (bytes < 1024) return `${bytes} B`;
    const kilobytes = Math.round(bytes / 1024);
    if (kilobytes < 1024) return `${kilobytes} KB`;
    const megabytes = (bytes / 1024 ** 2).toFixed(1);
    return Number(megabytes) < 1024 ? `${megabytes} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

export function buildFileTree(files: FileItem[]): TreeNode[] {
    const root: TreeNode[] = [];
    const nodeMap = new Map<string, TreeNode>();

    const sortedFiles = [...files].sort((a, b) => a.path.localeCompare(b.path));

    for (const file of sortedFiles) {
        const node: TreeNode = {
            name: file.name,
            path: file.path,
            isDir: file.is_dir,
            size: file.size,
            type: file.type,
            children: []
        };

        nodeMap.set(file.path, node);

        const parentPath = file.path.split('/').slice(0, -1).join('/');

        if (parentPath && nodeMap.has(parentPath)) {
            const parent = nodeMap.get(parentPath)!;
            parent.children.push(node);
        } else {
            root.push(node);
        }
    }

    return root;
}

export function calculateTotalSize(files: FileItem[]): number {
    return files.reduce((sum, file) => sum + file.size, 0);
}
