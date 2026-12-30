import { PackagingChip } from "./packaging-chip";
import { formatPrice } from "./supply-format";
import { VendorName } from "./vendor-name";
import type { ProjectSupplyPart, PurchasePlan } from "@/types/supply";

const HEAD = "px-2 py-1 font-normal";

/** What a plan buys, by distributor, and the lines only other distributors have. */
export function PurchasePlanLines({ plan, label, currency, parts }: {
  plan: PurchasePlan; label: string; currency: string; parts: ReadonlyMap<string, ProjectSupplyPart>;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs" aria-label={`${label}: lines`}>
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className={HEAD}>Part</th>
            <th className={HEAD}>Distributor part number</th>
            <th className={HEAD}>Packaging</th>
            <th className={`${HEAD} text-right`}>Needed</th>
            <th className={`${HEAD} text-right`}>To buy</th>
            <th className={`${HEAD} text-right`}>Unit price</th>
            <th className={`${HEAD} text-right`}>Cost</th>
          </tr>
        </thead>
        {plan.distributors.map((distributor) => (
          <tbody key={distributor.connector_id}>
            <tr className="border-t bg-muted/30">
              <th colSpan={6} scope="rowgroup" className="px-2 py-1 text-left font-medium">
                <span className="flex flex-wrap items-center gap-x-3">
                  <VendorName provider={distributor.provider} name={distributor.connector_name} />
                  <span className="font-normal text-muted-foreground">
                    {[
                      distributor.delivery === null ? "delivery not set" : Number(distributor.delivery) === 0 ? "free delivery" : `${formatPrice(distributor.delivery, currency, 2)} delivery`,
                      distributor.to_free_delivery ? `free with ${formatPrice(distributor.to_free_delivery, currency, 2)} more` : "",
                    ].filter(Boolean).join(", ")}
                  </span>
                </span>
              </th>
              <td className="px-2 py-1 text-right font-medium tabular-nums">{formatPrice(distributor.goods, currency, 2)}</td>
            </tr>
            {plan.lines.flatMap((line) => {
              if (line.connector_id !== distributor.connector_id) return [];
              const part = parts.get(line.key);
              return (
                <tr key={line.key} className="border-t border-dashed">
                  <td className="px-2 py-1">
                    {part?.mpn || line.key}
                    {part?.part_id && part.part_id !== line.part_id ? <span className="ml-1.5 text-muted-foreground">alternate</span> : null}
                  </td>
                  <td className="px-2 py-1">{line.sku}</td>
                  <td className="px-2 py-1"><PackagingChip packaging={line.packaging} /></td>
                  <td className="px-2 py-1 text-right tabular-nums">{line.need.toLocaleString()}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{line.quantity.toLocaleString()}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{formatPrice(line.unit_price, line.currency)}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{formatPrice(line.cost, currency, 2)}</td>
                </tr>
              );
            })}
          </tbody>
        ))}
        {plan.missing.length > 0 ? (
          <tbody>
            <tr className="border-t bg-muted/30"><th colSpan={7} scope="rowgroup" className="px-2 py-1 text-left font-medium text-destructive">Only at other distributors</th></tr>
            {plan.missing.map((key) => (
              <tr key={key} className="border-t border-dashed"><td colSpan={7} className="px-2 py-1">{parts.get(key)?.mpn || key}</td></tr>
            ))}
          </tbody>
        ) : null}
      </table>
    </div>
  );
}
