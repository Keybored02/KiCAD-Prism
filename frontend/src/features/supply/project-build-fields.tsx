import { Save } from "lucide-react";

import { Button } from "@/components/ui/button";
import { OptionSelect } from "@/components/ui/option-select";
import { NumberField } from "./number-field";
import { BY_PACKAGE, readSpares, sparesText } from "./spares-model";

const KINDS = [
  { value: "every", label: "Same for every part" },
  { value: "package", label: "By package" },
];

const PERCENT = { low: 0, high: 100, decimals: true, suffix: "%", className: "w-16" };

/** The boards and spares the project page is worked out for. `onSave` keeps them for a tracked project whose own are different. */
export function ProjectBuildFields({ boards, spares, onBoards, onSpares, onSave }: {
  boards: number; spares: string; onBoards: (next: number) => void; onSpares: (next: string) => void; onSave?: () => void;
}) {
  const read = readSpares(spares);
  return (
    <div role="group" aria-label="Build" className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <NumberField label="Boards" value={boards} low={1} high={1_000_000} className="w-24" onChange={onBoards} />
      <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-sm">Spares</span>
        <OptionSelect
          size="sm" label="Spares" value={read.kind} options={KINDS}
          onChange={(next) => onSpares(next === "package" ? sparesText(BY_PACKAGE) : "0")}
        />
        {read.kind === "every" ? (
          <NumberField label="Spares, percent" hideLabel {...PERCENT} value={read.percent} onChange={(percent) => onSpares(sparesText({ kind: "every", percent }))} />
        ) : (
          <>
            <NumberField label="01005 to 0603 passives" {...PERCENT} value={read.small} onChange={(small) => onSpares(sparesText({ ...read, small }))} />
            <NumberField label="Other parts" {...PERCENT} value={read.others} onChange={(others) => onSpares(sparesText({ ...read, others }))} />
          </>
        )}
      </span>
      {onSave ? <Button size="sm" variant="outline" onClick={onSave}><Save className="h-4 w-4" />Save for this project</Button> : null}
    </div>
  );
}
