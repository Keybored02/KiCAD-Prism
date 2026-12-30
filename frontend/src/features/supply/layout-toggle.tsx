import { LayoutList, Rows3 } from "lucide-react";

import { ViewSwitch, ViewSwitchItem } from "@/components/ui/view-switch";
import type { PartsLayout } from "./parts-layout";

const CHOICES = [
  { id: "compact", label: "Compact", icon: Rows3 },
  { id: "detailed", label: "Detailed, a row for each vendor", icon: LayoutList },
] as const;

/** Two icons that switch a parts list between its compact and detailed layouts. */
export function LayoutToggle({ layout, onChange }: { layout: PartsLayout; onChange: (layout: PartsLayout) => void }) {
  return (
    <ViewSwitch label="Layout">
      {CHOICES.map(({ id, label, icon: Icon }) => (
        <ViewSwitchItem key={id} active={layout === id} aria-label={label} title={label} onClick={() => onChange(id)}>
          <Icon />
        </ViewSwitchItem>
      ))}
    </ViewSwitch>
  );
}
