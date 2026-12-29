import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { OptionSelect } from "@/components/ui/option-select";

type Mode = "default" | "percent" | "auto";

const MODES = [
  { value: "default", label: "The workspace's setting" },
  { value: "percent", label: "A percent of every part" },
  { value: "auto", label: "By package" },
];

const modeOf = (spares: string): Mode => (spares === "" ? "default" : spares === "auto" ? "auto" : "percent");

/** The spares the project's cost is worked out with: the workspace's setting, one percent for every part, or by package. */
export function TrackSpares({ spares, onChange }: { spares: string; onChange: (next: string) => void }) {
  const mode = modeOf(spares);
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <section aria-label="Costing spares" className="space-y-1">
      <Label htmlFor="track-spares" className="text-xs font-medium text-muted-foreground">Spares</Label>
      <div className="flex items-center gap-2">
        <OptionSelect
          id="track-spares" value={mode} options={MODES}
          onChange={(next) => { setDraft(null); onChange(next === "default" ? "" : next === "auto" ? "auto" : "0"); }}
        />
        {mode === "percent" ? (
          <label className="flex items-center gap-1.5 text-sm">
            <Input
              inputMode="decimal" className="h-9 w-20" aria-label="Spare parts, percent" value={draft ?? spares}
              onChange={(event) => {
                const raw = event.target.value;
                setDraft(raw);
                const next = Number(raw);
                if (raw.trim() !== "" && Number.isFinite(next) && next >= 0 && next <= 100) onChange(String(next));
              }}
              onBlur={() => setDraft(null)}
            />
            %
          </label>
        ) : null}
      </div>
    </section>
  );
}
