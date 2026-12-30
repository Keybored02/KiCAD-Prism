import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AssessmentSettings, DeliveryCharge } from "@/types/supply";
import { currencyLabel } from "./supply-format";
import { useConnectorList } from "./use-supply-connectors";
import { VendorName } from "./vendor-name";

const AMOUNT = /^\d{1,6}(\.\d{1,2})?$/;

/** An amount of money, or none. What is typed is taken once it is an amount; leaving the field puts back the last one taken. */
function AmountInput({ label, value, placeholder, disabled, onChange }: {
  label: string; value: string | null; placeholder: string; disabled?: boolean; onChange: (next: string | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Input
      aria-label={label} inputMode="decimal" className="h-8 w-28 text-right tabular-nums" placeholder={placeholder} disabled={disabled} value={draft ?? value ?? ""}
      onChange={(event) => {
        setDraft(event.target.value);
        const next = event.target.value.trim().replace(",", ".");
        if (next === "" || AMOUNT.test(next)) onChange(next || null);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

/** What each distributor charges to deliver and the order from which it is free: what the purchase plans add to the parts. */
export function DeliveryCosts({ draft, currencies, onChange }: { draft: AssessmentSettings; currencies: readonly string[]; onChange: (next: AssessmentSettings) => void }) {
  const { data } = useConnectorList();
  const connectors = (data ?? []).filter((item) => item.enabled && !item.assembly_only).sort((a, b) => a.display_name.localeCompare(b.display_name));
  if (connectors.length === 0) return null;
  const set = (id: string, charge: DeliveryCharge | null) => {
    const { [id]: _was, ...others } = draft.delivery;
    onChange({ ...draft, delivery: charge ? { ...others, [id]: charge } : others });
  };
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Delivery costs</legend>
      <div className="overflow-x-auto">
        <table className="w-full border text-sm" aria-label="Delivery costs">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-2 py-1 font-normal">Distributor</th>
              <th className="px-2 py-1 font-normal">Cost</th>
              <th className="px-2 py-1 font-normal">Free from</th>
              <th className="px-2 py-1 font-normal">Currency</th>
            </tr>
          </thead>
          <tbody>
            {connectors.map((item) => {
              const charge = draft.delivery[item.id];
              const currency = charge?.currency ?? (item.currency || draft.base_currency);
              return (
                <tr key={item.id} className="border-t">
                  <td className="px-2 py-1"><VendorName provider={item.provider} name={item.display_name} /></td>
                  <td className="px-2 py-1">
                    <AmountInput
                      label={`Delivery cost of ${item.display_name}`} placeholder="Not set" value={charge?.cost ?? null}
                      onChange={(cost) => set(item.id, cost === null ? null : { cost, free_from: charge?.free_from ?? null, currency })}
                    />
                  </td>
                  <td className="px-2 py-1">
                    <AmountInput
                      label={`Free delivery from, ${item.display_name}`} placeholder="Never" value={charge?.free_from ?? null} disabled={!charge}
                      onChange={(free) => { if (charge) set(item.id, { ...charge, free_from: free }); }}
                    />
                  </td>
                  <td className="px-2 py-1">
                    {/* The empty value is what the select says when its value is set from outside. */}
                    <Select value={currency} disabled={!charge} onValueChange={(next) => { if (charge && next) set(item.id, { ...charge, currency: next }); }}>
                      <SelectTrigger className="h-8 w-28" aria-label={`Delivery currency of ${item.display_name}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {[...new Set([currency, ...currencies])].map((code) => <SelectItem key={code} value={code}>{currencyLabel(code)}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </fieldset>
  );
}
