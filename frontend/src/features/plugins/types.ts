import type { PrismJobState } from "@/lib/jobs";

/** Where a plugin comes from. */
export type PluginSource = (
    | { kind: "pypi"; package: string }
    | { kind: "github"; repository: string; file: string }
    | { kind: "repository"; repository: string; identifier: string }
    | { kind: "upload"; file: string; sha256: string }
) & {
    /** Packages of PyPI installed with it. */
    extras?: string[];
};

/** What someone who made files with a plugin in Prism wrote down. One without it may work as well. */
export interface PluginTested {
    version: string;
    kicad: string;
    /** The package on PyPI that has the command, when the KiCad plugin doesn't. */
    pypi: string;
    note: string;
}

export interface Plugin {
    id: string;
    name: string;
    source: PluginSource;
    /** Empty until its first installation ends. */
    version: string;
    enabled: boolean;
    pinned: boolean;
    commands: string[];
    /** The commands an administrator named, and the file each one starts. */
    starts: Record<string, string>;
    about: {
        summary: string;
        license: string;
        homepage: string;
        /** Files that can be given a command. */
        starts: string[];
        size: number;
    };
    ready: boolean;
    /** Why it doesn't work with this server's KiCad, or empty. */
    problem: string;
    tested: PluginTested | null;
    /** A newer version that works here, or empty. A pinned plugin has none. */
    update: string;
    /** Why Prism could not look for one, or empty. */
    check_error: string;
    job: { job_id: string; status: PrismJobState; message: string | null; error: string | null; percent: number | null } | null;
    etag: string;
}

export interface InstalledVersion {
    version: string;
    digest: string;
    installed_at: string;
    installed_by: string;
    ready: boolean;
}

export interface PluginDetails {
    plugin: Plugin;
    versions: InstalledVersion[];
    changes: { change: string; version: string; changed_at: string; changed_by: string }[];
}

export interface PluginRelease {
    version: string;
    published: string;
    prerelease: boolean;
    /** Why it won't work on this server, or empty. */
    problem: string;
}

export interface PluginRepository {
    id: number;
    name: string;
    url: string;
    plugins: number;
    checked_at: string | null;
    error: string;
}

export interface AvailablePlugin {
    identifier: string;
    name: string;
    description: string;
    author: string;
    repository: number;
    repository_url: string;
    /** The id it has once installed. */
    plugin: string;
    version: string;
    problem: string;
    tested: PluginTested | null;
}
