import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import type { AssessmentSettingsView } from "@/types/supply";
import { currencyLabel } from "./supply-format";
import { DefaultNote, SettingsGroup } from "./settings-group";

const FIELDS = ["base_currency"] as const;

/** The currency of every total. Boards and spares are the project's, delivery is the distributor's. */
export function SettingsCosting({ view, readOnly, onSaved }: { view: AssessmentSettingsView; readOnly: boolean; onSaved: (next: AssessmentSettingsView) => void }) {
  const defaults = view.defaults;
  return (
    <SettingsGroup title="Costing" fields={FIELDS} view={view} readOnly={readOnly} onSaved={onSaved}>
      {(draft, set) => (
        <div className="space-y-1.5">
          <Label htmlFor="setting-currency">Currency</Label>
          <span className="flex items-center">
            <Select value={draft.base_currency} onValueChange={(next) => set({ ...draft, base_currency: next })}>
              <SelectTrigger id="setting-currency" className="w-32"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(view.currencies ?? [draft.base_currency]).map((code) => <SelectItem key={code} value={code}>{currencyLabel(code)}</SelectItem>)}
              </SelectContent>
            </Select>
            <DefaultNote changed={draft.base_currency !== defaults.base_currency} text={defaults.base_currency} />
          </span>
        </div>
      )}
    </SettingsGroup>
  );
}
