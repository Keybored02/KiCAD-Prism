import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { LibraryPreviewViewport } from "./library-preview-viewport";
import { catalogPreviewUrl } from "./catalog-client";

export const shortHash = (value: string, length = 10) => (value ? value.slice(0, length) : "—");

export const humanize = (value: string) =>
  value
    .replace(/^field:/, "")
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());

/** A label and its value; `detail` is the hover hint. */
export function MetricCard({ label, value, detail }: { label: string; value: React.ReactNode; detail?: string }) {
  return (
    <div className="min-w-0 border bg-card px-3 py-2" title={detail}>
      <p className="truncate text-xs text-muted-foreground">{label}</p>
      <p className="truncate text-sm font-semibold">{value}</p>
    </div>
  );
}

export function DefinitionRows({ rows }: { rows: Array<{ label: string; value: React.ReactNode }> }) {
  return (
    <dl className="divide-y divide-border">
      {rows.map((row) => (
        <div key={row.label} className="grid gap-1 py-2 sm:grid-cols-3 sm:gap-3">
          <dt className="text-xs text-muted-foreground">{row.label}</dt>
          <dd className="min-w-0 break-words text-xs font-medium sm:col-span-2">{row.value || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PanelCard({
  title,
  action,
  children,
  className,
}: {
  title: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("gap-0 py-0", className)}>
      <CardHeader className="flex min-h-10 flex-row items-center justify-between gap-3 border-b px-3 py-1.5">
        <CardTitle className="truncate text-sm">{title}</CardTitle>
        {action}
      </CardHeader>
      <CardContent className="p-3">{children}</CardContent>
    </Card>
  );
}

export function PreviewImage({ previewId, label }: { previewId: string; label: string }) {
  return (
    <LibraryPreviewViewport viewportKey={previewId} className="h-64">
      <img
        src={catalogPreviewUrl(previewId)}
        alt={label}
        loading="lazy"
        decoding="async"
        draggable={false}
        className="pointer-events-none h-full w-full select-none object-contain p-3"
      />
    </LibraryPreviewViewport>
  );
}
