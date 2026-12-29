import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/** A failed load, with a button to try it again. */
export function LoadError({ error, onRetry, className }: {
  error: string | null;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <Alert variant="destructive" className={className}>
      <AlertDescription className="flex items-center justify-between gap-3">
        <span className="min-w-0 break-words">{error}</span>
        {onRetry && <Button type="button" size="sm" variant="outline" onClick={onRetry}>Retry</Button>}
      </AlertDescription>
    </Alert>
  );
}
