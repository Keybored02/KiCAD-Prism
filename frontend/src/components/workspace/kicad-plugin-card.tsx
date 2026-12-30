import { CircuitBoard } from "lucide-react";

import { CopyField } from "@/features/tracker-integration/copy-field";
import { fetchJson } from "@/lib/api";
import { useServerState } from "@/lib/server-state";

interface PluginVersion {
  download_url: string;
  /** Empty when this server has no plugin files to offer. */
  repository_url: string;
}

/** How to get Prism's plugin into KiCad. */
export function KiCadPluginCard() {
  const plugin = useServerState(["kicad-plugin"], (signal) =>
    fetchJson<PluginVersion>("/api/plugin/version", { signal }, "Failed to load the KiCad plugin"));
  if (!plugin.data) return null;
  const { repository_url: repository, download_url: download } = plugin.data;

  return (
    <div className="flex items-start gap-4 rounded-2xl border border-border bg-card/40 p-6">
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <CircuitBoard className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1 space-y-3">
        <div className="space-y-1">
          <p className="text-lg font-semibold text-foreground">KiCad plugin</p>
          <p className="max-w-xl text-sm text-muted-foreground">
            See your uncommitted changes, commit, push and open the project in Prism, from inside KiCad.
          </p>
        </div>
        {repository ? (
          <CopyField
            label="Repository address"
            value={repository}
            copyLabel="Copy the repository address"
            hint="In KiCad, open Plugin and Content Manager, select Manage and add this address. Then install Prism from its list."
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            <a className="text-foreground hover:text-primary" href={download} target="_blank" rel="noreferrer">Download the file for your system</a>
            , then select Install from File in KiCad&apos;s Plugin and Content Manager.
          </p>
        )}
      </div>
    </div>
  );
}
