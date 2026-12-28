import { TableHead, TableHeader } from "@/components/ui/table-header";
import type { BudgetShare } from "@/types/supply";

/** What a change would add to each connector's committed share: parts that fit, parts that would wait, calls a day. */
export function BudgetPreview({ connectors }: { connectors: readonly BudgetShare[] }) {
  return (
    <table className="w-full text-xs" aria-label="Daily call limit">
      <TableHeader>
        <TableHead className="py-1 pr-2">Distributor</TableHead>
        <TableHead numeric className="px-2">Adds a day</TableHead>
        <TableHead numeric className="px-2">Read</TableHead>
        <TableHead numeric className="px-2">Waits for room</TableHead>
        <TableHead numeric className="pl-2">Free after</TableHead>
      </TableHeader>
      <tbody>
        {connectors.map((item) => (
          <tr key={item.connector_id} className="border-t">
            <td className="py-1 pr-2">{item.name}</td>
            <td className="px-2 text-right tabular-nums">{item.adds_calls ?? 0} calls</td>
            <td className="px-2 text-right tabular-nums">{item.admitted_new ?? 0}</td>
            <td className="px-2 text-right tabular-nums">{(item.waiting_new ?? 0) > 0 ? <span className="text-warning">{item.waiting_new}</span> : 0}</td>
            <td className="pl-2 text-right tabular-nums">{item.free} of {item.capacity}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
