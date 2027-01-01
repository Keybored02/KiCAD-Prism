import { useEffect, useState, type ReactNode } from "react";
import { ListChecks } from "lucide-react";

import { SHOWN_SEVERITIES } from "@/components/design-checks/check-data";
import { CheckGroup } from "@/components/design-checks/check-group";
import { SeverityCounts } from "@/components/design-checks/severity-counts";
import { Badge } from "@/components/ui/badge";
import { LoadError } from "@/components/ui/load-error";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingState } from "@/components/ui/loading-state";

import * as api from "../../api";
import type { ReleaseEvidence, ReleaseMember } from "../../types";

export function EvidenceWarnings({
    projectId,
    buildId,
    members,
    warnings,
    evidence,
}: {
    projectId: string;
    buildId: string;
    members: ReleaseMember[];
    warnings?: string[];
    evidence: ReleaseEvidence[];
}) {
    const groups = groupedWarningLines(warnings ?? []);
    const electrical = evidence.filter((item) => Object.keys(item.counts).length > 0);
    if (electrical.length === 0 && groups.length === 0) {
        return <p className="text-sm text-muted-foreground">No DRC or ERC evidence</p>;
    }

    return (
        <div className="space-y-2" aria-label="Build warnings">
            {electrical.map((item) => (
                <ElectricalEvidenceCard
                    key={item.kind}
                    projectId={projectId}
                    buildId={buildId}
                    members={members}
                    item={item}
                />
            ))}
            {groups.map((group) => (
                <WarningGroupCard key={group.label} group={group} />
            ))}
        </div>
    );
}

function ElectricalEvidenceCard({
    projectId,
    buildId,
    members,
    item,
}: {
    projectId: string;
    buildId: string;
    members: ReleaseMember[];
    item: ReleaseEvidence;
}) {
    const [violations, setViolations] = useState<ElectricalViolation[] | null>(null);
    const [loadError, setLoadError] = useState("");
    const reportPath = evidenceReportPath(members, item.kind);

    useEffect(() => {
        if (!reportPath) {
            setViolations([]);
            setLoadError("");
            return;
        }
        let cancelled = false;
        setViolations(null);
        setLoadError("");
        void api.memberJson(projectId, buildId, reportPath)
            .then((payload) => {
                if (!cancelled) setViolations(collectViolations(payload));
            })
            .catch((cause: unknown) => {
                if (!cancelled) {
                    setViolations([]);
                    setLoadError(cause instanceof Error ? cause.message : String(cause));
                }
            });
        return () => {
            cancelled = true;
        };
    }, [projectId, buildId, reportPath]);

    const name = item.kind.toUpperCase();
    const grouped = groupedElectrical(violations ?? []);

    return (
        <section aria-label={name} className="border">
            <ListBar title={name}>
                <SeverityCounts rules={[{ kind: item.kind, rule: "", count: 0, bySeverity: item.counts }]} />
            </ListBar>
            {violations === null && <LoadingState label="Loading violations" className="min-h-16" />}
            {loadError && <LoadError error={loadError} className="m-3" />}
            {violations && grouped.length === 0 && !loadError && <EmptyState icon={ListChecks} title="No violations" />}
            {grouped.map(({ severity, type, title, violations: broken }) => (
                <CheckGroup
                    sticky
                    key={`${severity}-${type}`}
                    title={title}
                    aside={SHOWN_SEVERITIES.has(severity)
                        ? <SeverityCounts rules={[{ kind: item.kind, rule: type, count: broken.length, bySeverity: { [severity]: broken.length } }]} />
                        : <Badge variant="secondary">{broken.length} {severity}</Badge>}
                >
                    <Lines lines={broken} />
                </CheckGroup>
            ))}
        </section>
    );
}

function WarningGroupCard({ group }: { group: { label: string; items: string[] } }) {
    const title = humanizeType(group.label);
    return (
        <section aria-label={title} className="border">
            <CheckGroup
                sticky
                title={title}
                aside={(
                    <Badge variant="warning" className="border-transparent">
                        {group.items.length} warning{group.items.length === 1 ? "" : "s"}
                    </Badge>
                )}
            >
                <Lines lines={group.items.map((description, index) => ({ id: String(index), description }))} />
            </CheckGroup>
        </section>
    );
}

function ListBar({ title, children }: { title: string; children: ReactNode }) {
    return (
        <div className="flex flex-wrap items-center gap-2 border-b bg-card px-3 py-2">
            <h4 className="text-sm font-medium">{title}</h4>
            {children}
        </div>
    );
}

/** One row each: what is wrong, and the items it is about. */
function Lines({ lines }: { lines: { id: string; description: string; items?: string }[] }) {
    return (
        <ul className="text-sm">
            {lines.map(({ id, description, items }) => (
                <li key={id} className="break-words border-t py-2 pl-9 pr-3">
                    {description}
                    {items && <span className="block whitespace-pre-line text-xs text-muted-foreground">{items}</span>}
                </li>
            ))}
        </ul>
    );
}

type ElectricalViolation = {
    id: string;
    type: string;
    severity: string;
    description: string;
    /** The items it is about, one on each line. */
    items: string;
};

function evidenceReportPath(members: ReleaseMember[], kind: ReleaseEvidence["kind"]): string | undefined {
    const reportKind = `${kind}_report`;
    return members.find((member) => member.member_kind === reportKind)?.path
        ?? members.find((member) => member.path.endsWith(`evidence/${kind}.json`))?.path;
}

function collectViolations(report: unknown): ElectricalViolation[] {
    if (!report || typeof report !== "object") return [];
    const payload = report as Record<string, unknown>;
    const items: ElectricalViolation[] = [];
    const push = (value: unknown) => {
        if (!value || typeof value !== "object") return;
        const row = value as Record<string, unknown>;
        if (row.excluded || row.ignored || row.waived) return;
        const type = String(row.type || "other");
        items.push({
            id: String(items.length),
            type,
            severity: String(row.severity || "unknown").trim().toLowerCase() || "unknown",
            description: String(row.description || type || "Violation"),
            items: Array.isArray(row.items)
                ? row.items.map((item) => String((item as { description?: unknown } | null)?.description ?? "")).join("\n").trim() : "",
        });
    };
    for (const key of ["violations", "unconnected_items", "schematic_parity"]) {
        const list = payload[key];
        if (Array.isArray(list)) list.forEach(push);
    }
    const sheets = payload.sheets;
    if (Array.isArray(sheets)) {
        for (const sheet of sheets) {
            if (sheet && typeof sheet === "object") {
                const list = (sheet as { violations?: unknown }).violations;
                if (Array.isArray(list)) list.forEach(push);
            }
        }
    }
    return items;
}

function groupedElectrical(items: ElectricalViolation[]): {
    severity: string;
    type: string;
    title: string;
    violations: ElectricalViolation[];
}[] {
    const groups = new Map<string, { severity: string; type: string; title: string; violations: ElectricalViolation[] }>();
    for (const item of items) {
        const key = `${item.severity}\0${item.type}`;
        const existing = groups.get(key);
        if (existing) existing.violations.push(item);
        else {
            groups.set(key, {
                severity: item.severity,
                type: item.type,
                title: humanizeType(item.type),
                violations: [item],
            });
        }
    }
    const rank = ["error", "warning", "exclusion", "unknown"];
    return [...groups.values()].sort((left, right) => {
        const leftRank = rank.indexOf(left.severity);
        const rightRank = rank.indexOf(right.severity);
        if (leftRank !== rightRank) return (leftRank === -1 ? 99 : leftRank) - (rightRank === -1 ? 99 : rightRank);
        return left.title.localeCompare(right.title);
    });
}

function humanizeType(type: string): string {
    const cleaned = type.replace(/[_-]+/g, " ").trim();
    return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : "Other";
}

const ELECTRICAL_SUMMARY = /^(DRC|ERC):\s*\d+\s+error-severity/i;

function shortenWarning(text: string): string {
    const match = text.match(/(\S+\.(?:step|wrl|stp|iges))\s+resolves outside/i);
    if (match) return `${match[1]} is outside the closure`;
    return text;
}

function groupedWarningLines(warnings: string[]): { label: string; items: string[] }[] {
    const groups = new Map<string, { label: string; items: string[] }>();
    for (const warning of warnings) {
        if (ELECTRICAL_SUMMARY.test(warning)) continue;
        const colon = warning.indexOf(":");
        const label = colon > 0 ? warning.slice(0, colon).trim() : "warning";
        const rest = colon > 0 ? warning.slice(colon + 1).trim() : warning;
        const key = label.toLowerCase();
        const group = groups.get(key);
        const item = shortenWarning(rest);
        if (group) group.items.push(item);
        else groups.set(key, { label, items: [item] });
    }
    return [...groups.values()];
}
