import { ChevronRight, Download, Package } from "lucide-react";
import { Fragment, useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { TableHead, TableHeader } from "@/components/ui/table-header";
import { cn } from "@/lib/utils";
import type { ProjectPurchasePlans, ProjectSupplyPart, PurchasePlan } from "@/types/supply";
import { CollapsibleSection } from "./collapsible-section";
import { FoldSection } from "./fold-section";
import { LoadError } from "./load-error";
import { PurchasePlanLines } from "./purchase-plan-lines";
import { planRows, REASON, type PlanRow } from "./purchase-plans-model";
import { getPurchasePlans, purchasePlanUrl } from "./supply-api";
import { formatAgo, formatPrice } from "./supply-format";
import { TestDataChip } from "./test-data-chip";
import { useLoaded } from "./use-loaded";
import { VendorName } from "./vendor-name";

interface PlansProps {
  projectId: string;
  variant: string;
  boards: number;
  spares: string;
  parts: readonly ProjectSupplyPart[];
  /** Whether the person can set a distributor's delivery cost. */
  canSetDelivery: boolean;
}

/** Where a distributor's delivery cost is set. */
const SOURCES = "/?section=supply&supplyView=sources";

const HEAD = "px-3 py-2";
const small = "block text-xs text-muted-foreground";

/** The delivery a plan adds up, or how many of its distributors have no cost set. */
function Delivery({ plan, currency, canSet }: { plan: PurchasePlan; currency: string; canSet: boolean }) {
  const unset = plan.distributors.filter((item) => item.delivery === null).length;
  const link = (text: string) => (canSet ? <Link to={SOURCES} title="Set it in Supply, Sources" className="text-primary hover:underline">{text}</Link> : text);
  if (unset === plan.distributors.length) return <span className="text-muted-foreground">{link("Not set")}</span>;
  return (
    <>
      {formatPrice(plan.delivery, currency, 2)}
      {unset > 0 ? <span className={small}>{link(`${unset} not set`)}</span> : null}
    </>
  );
}

function PlanCells({ row, lines, currency, canSet, open, onOpen, href }: { row: PlanRow; lines: string; currency: string; canSet: boolean; open: boolean; onOpen: () => void; href: string }) {
  const { plan, label, saves } = row;
  return (
    <tr className="border-t align-top hover:bg-muted/30">
      <td className="px-3 py-2">
        <button type="button" aria-expanded={open} className="flex items-start gap-1 text-left font-medium" onClick={onOpen}>
          <ChevronRight className={cn("mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
          <span>{label}<TestDataChip show={plan.test_data} />{saves ? <span className="block text-xs font-normal text-success">{saves}</span> : null}</span>
        </button>
      </td>
      <td className="px-3 py-2">
        <span className="flex flex-wrap gap-x-3">
          {plan.distributors.map((item) => <VendorName key={item.connector_id} provider={item.provider} name={item.connector_name} />)}
        </span>
      </td>
      <td className="px-3 py-2 text-right tabular-nums">
        {formatPrice(plan.goods, currency, 2)}
        {lines ? <span className={small}>{lines}</span> : null}
        {plan.extra_pieces > 0 ? <span className={small}>{formatPrice(plan.extra_cost, currency, 2)} left over</span> : null}
      </td>
      <td className="px-3 py-2 text-right tabular-nums"><Delivery plan={plan} currency={currency} canSet={canSet} /></td>
      <td className="px-3 py-2 text-right font-medium tabular-nums">
        {formatPrice(plan.total, currency, 2)}
      </td>
      <td className="px-3 py-1 text-right">
        <Button asChild variant="ghost" size="icon-sm">
          <a href={href} title="Download as a zip" aria-label={`Download as a zip: ${label}`}><Download className="h-4 w-4" /></a>
        </Button>
      </td>
    </tr>
  );
}

/** What the figures rest on: list prices, how old, and what was not looked at. */
function basis(plans: ProjectPurchasePlans, rows: readonly PlanRow[]): string {
  const reads = rows.flatMap((row) => (row.plan.oldest_read ? [row.plan.oldest_read] : [])).sort();
  return [
    rows.length === 1 ? "No cheaper way found" : "",
    "VAT and duties not included",
    reads.length > 0 ? `oldest price read ${formatAgo(reads[0])}` : "",
    plans.without_rate.length > 0 ? `no exchange rate for ${plans.without_rate.join(", ")}` : "",
    plans.left_out.length > 0 ? `${plans.left_out.length} ${plans.left_out.length === 1 ? "distributor" : "distributors"} not compared` : "",
  ].filter(Boolean).join(" · ");
}

/** The lines that cannot be bought and why, closed until opened. */
function NotBought({ plans, parts }: { plans: ProjectPurchasePlans; parts: ReadonlyMap<string, ProjectSupplyPart> }) {
  if (plans.not_bought.length === 0) return null;
  return (
    <CollapsibleSection id="lines-not-bought" title="Lines not bought" count={plans.not_bought.length} startOpen={false} remembers={false}>
      <ul className="themed-scrollbar max-h-48 divide-y divide-dashed overflow-y-auto text-xs">
        {plans.not_bought.map((line) => (
          <li key={line.key} className="flex justify-between gap-3 px-3 py-1">
            <span className="min-w-0 truncate">{line.mpn || parts.get(line.key)?.references || "No part number"}</span>
            <span className="shrink-0 text-muted-foreground">{REASON[line.reason]}</span>
          </li>
        ))}
      </ul>
    </CollapsibleSection>
  );
}

/** How much of the BOM the plans' totals cover, when some lines cannot be bought. */
function covered(plans: ProjectPurchasePlans): string {
  const bought = new Set(plans.current?.lines.map((line) => line.key)).size;
  return plans.not_bought.length > 0 ? `${bought.toLocaleString()} of ${(bought + plans.not_bought.length).toLocaleString()} lines` : "";
}

function Plans({ projectId, variant, boards, spares, parts, canSetDelivery }: PlansProps) {
  const fetcher = useCallback((signal: AbortSignal) => getPurchasePlans(projectId, variant, boards, spares, signal), [projectId, variant, boards, spares]);
  const loaded = useLoaded<ProjectPurchasePlans>(`projects/${projectId}/purchase-plans/${variant}|${boards}|${spares}`, fetcher, "Could not load the purchase plans", { keepPrevious: true });
  const [open, setOpen] = useState<string | null>(null);
  const byKey = useMemo(() => new Map(parts.map((part) => [part.key, part])), [parts]);
  const plans = loaded.data;
  if (!plans) return loaded.status === "error" ? <LoadError error={loaded.error} onRetry={loaded.retry} /> : <Skeleton className="h-28 w-full" aria-label="Loading the purchase plans" />;
  const rows = planRows(plans);
  return (
    <div className="space-y-3">
      {rows.length === 0 ? <EmptyState icon={Package} title="No line can be bought" className="border border-dashed" /> : (
        <div className="space-y-1">
          <div className="overflow-x-auto border">
            <table className="w-full text-sm" aria-label="Suggested purchase plans">
              <TableHeader variant="framed">
                <TableHead className={HEAD}>Plan</TableHead>
                <TableHead className={HEAD}>Distributors</TableHead>
                <TableHead numeric className={HEAD}>Parts</TableHead>
                <TableHead numeric className={HEAD}>Delivery</TableHead>
                <TableHead numeric className={HEAD}>Total</TableHead>
                <TableHead className={HEAD}><span className="sr-only">Download</span></TableHead>
              </TableHeader>
              <tbody>
                {rows.map((row) => (
                  <Fragment key={row.name}>
                    <PlanCells
                      row={row} lines={covered(plans)} currency={plans.currency} canSet={canSetDelivery} open={open === row.name} onOpen={() => setOpen(open === row.name ? null : row.name)}
                      href={purchasePlanUrl(projectId, row.name, variant, plans.build_quantity, plans.spares)}
                    />
                    {open === row.name ? (
                      <tr className="border-t"><td colSpan={6} className="px-3 pb-3 pl-8"><PurchasePlanLines plan={row.plan} label={row.label} currency={plans.currency} parts={byKey} /></td></tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">{basis(plans, rows)}</p>
        </div>
      )}
      <NotBought plans={plans} parts={byKey} />
    </div>
  );
}

/** What buying the build costs now, delivery included, and the ways to pay less. Worked out once opened. */
export function PurchasePlans(props: PlansProps) {
  return <FoldSection title="Suggested purchase plans"><Plans {...props} /></FoldSection>;
}
