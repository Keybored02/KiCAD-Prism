import { LoadError } from "@/components/ui/load-error";
import { cn } from "@/lib/utils";

/** In place of a list or a figure whose read failed, so it never reads as empty: the error and a Retry. */
export function ReadFailed({ error, onRetry, className }: { error: string; onRetry: () => void; className?: string }) {
  return <LoadError error={error} onRetry={onRetry} className={cn("m-2 w-auto", className)} />;
}
