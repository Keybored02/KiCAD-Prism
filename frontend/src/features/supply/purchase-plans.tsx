import { ChevronRight, Download } from "lucide-react";
import { Fragment, useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { ProjectPurchasePlans, ProjectSupplyPart, PurchasePlan } from "@/types/supply";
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

const HEAD = "px-2 py-1 font-normal";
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

function PlanCells({ row, currency, canSet, open, onOpen, href }: { row: PlanRow; currency: string; canSet: boolean; open: boolean; onOpen: () => void; href: string }) {
  const { plan, label, saves } = row;
  return (
    <tr className="border-t align-top hover:bg-muted/30">
      <td className="px-2 py-1.5">
        <button type="button" aria-expanded={open} className="flex items-start gap-1 text-left font-medium" onClick={onOpen}>
          <ChevronRight className={cn("mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
          <span>{label}<TestDataChip show={plan.test_data} />{saves ? <span className="block text-xs font-normal text-success">{saves}</span> : null}</span>
        </button>
      </td>
      <td className="px-2 py-1.5">
        <span className="flex flex-wrap gap-x-3">
          {plan.distributors.map((item) => <VendorName key={item.connector_id} provider={item.provider} name={item.connector_name} />)}
        </span>
      </td>
      <td className="px-2 py-1.5 text-right tabular-nums">
        {formatPrice(plan.goods, currency, 2)}
        {plan.extra_pieces > 0 ? <span className={small}>{formatPrice(plan.extra_cost, currency, 2)} left over</span> : null}
      </td>
      <td className="px-2 py-1.5 text-right tabular-nums"><Delivery plan={plan} currency={currency} canSet={canSet} /></td>
      <td className="px-2 py-1.5 text-right font-medium tabular-nums">
        {formatPrice(plan.total, currency, 2)}
      </td>
      <td className="px-2 py-1 text-right">
        <Button asChild variant="ghost" size="icon" className="h-7 w-7">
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
    "VAT and duties not included",
    reads.length > 0 ? `oldest price read ${formatAgo(reads[0])}` : "",
    plans.without_rate.length > 0 ? `no exchange rate for ${plans.without_rate.join(", ")}` : "",
    plans.left_out.length > 0 ? `${plans.left_out.length} ${plans.left_out.length === 1 ? "distributor" : "distributors"} not compared` : "",
  ].filter(Boolean).join(" · ");
}

/** How many lines cannot be bought; opened, which ones and why. */
function NotBought({ plans, parts }: { plans: ProjectPurchasePlans; parts: ReadonlyMap<string, ProjectSupplyPart> }) {
  if (plans.not_bought.length === 0) return null;
  return (
    <Collapsible aria-label="Lines not bought" role="region" className="border">
      <CollapsibleTrigger className="group flex w-full items-center gap-1 bg-muted/30 px-2 py-1 text-left text-xs font-medium text-destructive hover:bg-muted/50">
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
        {plans.not_bought.length} {plans.not_bought.length === 1 ? "line" : "lines"} not bought
      </CollapsibleTrigger>
      <CollapsibleContent asChild>
        <ul className="themed-scrollbar max-h-48 divide-y divide-dashed overflow-y-auto border-t text-xs">
          {plans.not_bought.map((line) => (
            <li key={line.key} className="flex justify-between gap-3 px-2 py-1">
              <span className="min-w-0 truncate">{line.mpn || parts.get(line.key)?.references || "No part number"}</span>
              <span className="shrink-0 text-muted-foreground">{REASON[line.reason]}</span>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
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
      {rows.length === 0 ? <div className="border border-dashed p-6 text-sm text-muted-foreground">No line can be bought</div> : (
        <div className="space-y-1">
          <div className="overflow-x-auto border">
            <table className="w-full text-sm" aria-label="Suggested purchase plans">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className={HEAD}>Plan</th>
                  <th className={HEAD}>Distributors</th>
                  <th className={`${HEAD} text-right`}>Parts</th>
                  <th className={`${HEAD} text-right`}>Delivery</th>
                  <th className={`${HEAD} text-right`}>Total</th>
                  <th className={HEAD}><span className="sr-only">Download</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <Fragment key={row.name}>
                    <PlanCells
                      row={row} currency={plans.currency} canSet={canSetDelivery} open={open === row.name} onOpen={() => setOpen(open === row.name ? null : row.name)}
                      href={purchasePlanUrl(projectId, row.name, variant, plans.build_quantity, plans.spares)}
                    />
                    {open === row.name ? (
                      <tr className="border-t"><td colSpan={6} className="p-2 pl-7"><PurchasePlanLines plan={row.plan} label={row.label} currency={plans.currency} parts={byKey} /></td></tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length === 1 ? <p className="text-sm">No cheaper way found</p> : null}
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
