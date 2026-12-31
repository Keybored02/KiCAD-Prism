import { OptionSelect } from "@/components/ui/option-select";
import { Label } from "@/components/ui/label";
import { NumberField } from "./number-field";
import { BY_PACKAGE, readSpares, sparesText } from "./spares-model";

const KINDS = [
  { value: "every", label: "Same for every part" },
  { value: "package", label: "By package" },
];

const PERCENT = { low: 0, high: 100, decimals: true, suffix: "%", className: "w-16" };

/** The spares a project is costed with: one percent for every part, or one for small passives and one for the rest. */
export function SparesFields({ spares, onChange }: { spares: string; onChange: (next: string) => void }) {
  const read = readSpares(spares);
  return (
    <section aria-label="Spares" className="space-y-1">
      <Label htmlFor="track-spares" className="text-xs font-medium text-muted-foreground">Spares</Label>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <OptionSelect
          id="track-spares" className="w-48" value={read.kind} options={KINDS}
          onChange={(next) => onChange(next === "package" ? sparesText(BY_PACKAGE) : "0")}
        />
        {read.kind === "every" ? (
          <NumberField label="Spares, percent" hideLabel {...PERCENT} value={read.percent} onChange={(percent) => onChange(sparesText({ kind: "every", percent }))} />
        ) : null}
      </div>
      {read.kind === "package" ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
          <NumberField label="01005 to 0603 passives" {...PERCENT} value={read.small} onChange={(small) => onChange(sparesText({ ...read, small }))} />
          <NumberField label="Other parts" {...PERCENT} value={read.others} onChange={(others) => onChange(sparesText({ ...read, others }))} />
        </div>
      ) : null}
    </section>
  );
}
