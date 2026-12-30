import { Badge } from "@/components/ui/badge";

import { SHOWN_SEVERITIES, totals, type CheckRule } from "./check-data";

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** How many errors and warnings, or that there are none. */
export function SeverityCounts({ rules, severities = SHOWN_SEVERITIES }: { rules: CheckRule[]; severities?: ReadonlySet<string> }) {
    const counts = totals(rules);
    const of = (severity: string) => (severities.has(severity) ? counts[severity] ?? 0 : 0);
    const [error, warning, exclusion] = [of("error"), of("warning"), of("exclusion")];
    return (
        <>
            {error > 0 && <Badge variant="destructive">{counted(error, "error")}</Badge>}
            {warning > 0 && <Badge variant="warning" className="border-transparent">{counted(warning, "warning")}</Badge>}
            {exclusion > 0 && <Badge variant="secondary">{exclusion} excluded</Badge>}
            {!error && !warning && !exclusion && <Badge variant="success" className="border-transparent">No violations</Badge>}
        </>
    );
}
