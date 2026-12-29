import { AlertTriangle, RefreshCw } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { AlertStrip } from "@/components/ui/alert";

interface WorkspaceRefreshNoticeProps {
  /** Why the latest refresh failed; the notice renders nothing when null. */
  refreshError: string | null;
  refresh: () => Promise<void>;
}

/**
 * Tells the reviewer that what they see is the last good load, not the
 * current state, and offers to try again. The data stays on screen: a
 * failed background refresh must not take a working project list away.
 */
export function WorkspaceRefreshNotice({ refreshError, refresh }: WorkspaceRefreshNoticeProps) {
  const [retrying, setRetrying] = useState(false);
  if (!refreshError) return null;

  const retry = async () => {
    setRetrying(true);
    try {
      await refresh();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <AlertStrip variant="warning" role="status">
      <AlertTriangle aria-hidden className="text-warning" />
      <span className="min-w-0 flex-1 truncate">
        Could not refresh the workspace: {refreshError}. Showing the last loaded data.
      </span>
      <Button variant="outline" size="xs" className="shrink-0" onClick={() => void retry()} disabled={retrying}>
        <RefreshCw className={retrying ? "mr-1 h-3 w-3 animate-spin" : "mr-1 h-3 w-3"} aria-hidden />
        {retrying ? "Retrying…" : "Retry"}
      </Button>
    </AlertStrip>
  );
}
