import { Settings } from "lucide-react";

import { Button } from "@/components/ui/button";
import { usePluginNotice } from "@/features/plugins/use-plugin-notice";

/** Opens Settings. A dot says that something there waits for an administrator. */
export function SettingsButton({ isAdmin, onClick }: { isAdmin: boolean; onClick: () => void }) {
  const notice = usePluginNotice(isAdmin);
  const label = notice ? `Open settings: ${notice}` : "Open settings";
  return (
    <Button variant="outline" size="icon" className="relative" onClick={onClick} aria-label={label} title={notice || undefined}>
      <Settings className="h-4 w-4" />
      {notice && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-primary" aria-hidden />}
    </Button>
  );
}
