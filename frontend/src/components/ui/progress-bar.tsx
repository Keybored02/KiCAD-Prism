import { cn } from "@/lib/utils";

/** How far a job is, from 0 to 100. `tone` marks a share that has run out. */
export function ProgressBar({ value, label, tone = "primary", className }: {
  value: number;
  label: string;
  tone?: "primary" | "destructive";
  className?: string;
}) {
  const percent = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
    >
      <div
        className={cn("h-full transition-[width] duration-300", tone === "destructive" ? "bg-destructive" : "bg-primary")}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}
