import { useState } from "react";

import { Input } from "@/components/ui/input";

/** A number with its label, taken on Enter or when the field is left. What is not a number in range goes back to the last one. */
export function NumberField({ label, hideLabel, value, low, high, decimals = false, suffix, disabled, className = "w-20", onChange }: {
  label: string; hideLabel?: boolean; value: number; low: number; high: number; decimals?: boolean; suffix?: string; disabled?: boolean; className?: string;
  onChange: (next: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const apply = () => {
    if (draft === null) return;
    const next = Number(decimals ? draft.trim().replace(",", ".") : draft.replace(/[,\s]/g, ""));
    setDraft(null);
    if (draft.trim() !== "" && Number.isFinite(next) && next >= low && next <= high && next !== value) onChange(next);
  };
  return (
    <label className="flex items-center gap-1.5 text-sm">
      {hideLabel ? null : label}
      <Input
        aria-label={hideLabel ? label : undefined}
        className={`h-8 ${className}`} inputMode={decimals ? "decimal" : "numeric"} disabled={disabled} value={draft ?? String(value)}
        onChange={(event) => setDraft(event.target.value)} onBlur={apply} onKeyDown={(event) => { if (event.key === "Enter") apply(); }}
      />
      {suffix}
    </label>
  );
}
