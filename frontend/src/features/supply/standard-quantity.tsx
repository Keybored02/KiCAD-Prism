import { toast } from "sonner";

import type { AssessmentSettingsView } from "@/types/supply";
import { NumberField } from "./number-field";
import { getAssessmentSettings, saveAssessmentSettings } from "./supply-api";
import { useLoaded } from "./use-loaded";

const fetcher = (signal: AbortSignal) => getAssessmentSettings(signal);

/** The quantity the lists show a price for, unless a part has its own. Administrators change it. */
export function StandardQuantity({ canEdit }: { canEdit: boolean }) {
  const view = useLoaded<AssessmentSettingsView>("settings/assessment", fetcher, "Could not load the settings").data;
  if (!view) return null;
  const [low, high] = view.ranges.price_quantity;
  const save = (quantity: number) => void saveAssessmentSettings({ ...view.settings, price_quantity: quantity }).catch((error: Error) => toast.error(error.message));
  return <NumberField label="Price quantity" className="w-24" value={view.settings.price_quantity} low={low} high={high} disabled={!canEdit} onChange={save} />;
}
