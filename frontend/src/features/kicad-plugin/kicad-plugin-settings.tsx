import { Heading } from "@/components/ui/heading";
import { LoadError } from "@/components/ui/load-error";
import { Skeleton } from "@/components/ui/skeleton";
import { CopyField } from "@/features/tracker-integration/copy-field";
import { fetchJson } from "@/lib/api";
import { useServerState } from "@/lib/server-state";

interface PluginVersion {
    download_url: string;
    /** Empty when this server has no plugin files to offer. */
    repository_url: string;
}

/** Settings → KiCad plugin: how to get Prism's plugin into KiCad. */
export function KiCadPluginSettings() {
    const read = useServerState(["kicad-plugin"], (signal) =>
        fetchJson<PluginVersion>("/api/plugin/version", { signal }, "Failed to load the KiCad plugin"));
    const plugin = read.data;

    return (
        <section className="flex flex-col gap-4">
            <div>
                <Heading level="section">KiCad plugin</Heading>
                <p className="max-w-xl text-sm text-muted-foreground">
                    See your uncommitted changes, commit, push and open the project in Prism, from inside KiCad. The Prism agent
                    comes with it.
                </p>
            </div>

            {read.error && !plugin && <LoadError error={read.error.message} onRetry={() => void read.refresh()} />}
            {!plugin && !read.error && <Skeleton className="h-24 w-full" />}
            {plugin?.repository_url && (
                <>
                    <CopyField label="Repository address" value={plugin.repository_url} copyLabel="Copy the repository address" />
                    <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">
                        <li>In KiCad, open <strong>Plugin and Content Manager</strong> and select <strong>Manage…</strong>.</li>
                        <li>Select <strong>+</strong>, paste the address and save.</li>
                        <li>Choose <strong>Prism</strong> in the repository list and select <strong>Install</strong>.</li>
                        <li>Select <strong>Apply Pending Changes</strong>.</li>
                    </ol>
                    <p className="text-sm text-muted-foreground">KiCad then tells you when a new version is out.</p>
                </>
            )}
            {plugin && !plugin.repository_url && (
                <p className="max-w-xl text-sm">
                    This server does not have the plugin files.{" "}
                    <a className="underline underline-offset-4 hover:text-primary" href={plugin.download_url} target="_blank" rel="noreferrer">
                        Download the file for your system
                    </a>
                    , then select <strong>Install from File…</strong> in KiCad&apos;s <strong>Plugin and Content Manager</strong>.
                </p>
            )}
        </section>
    );
}
