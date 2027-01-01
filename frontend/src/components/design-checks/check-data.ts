import { ApiHttpError, fetchDesignJson } from "@/lib/api";

/** What one run checks: ERC the schematic, DRC the board. */
export type CheckKind = "erc" | "drc";
/** KiCad's DRC also lists unconnected items and differences from the schematic. */
type ViolationKind = CheckKind | "unconnected" | "parity";

type Severities = Record<string, number>;

export interface CheckRule {
    kind: ViolationKind;
    rule: string;
    count: number;
    bySeverity: Severities;
}

export interface Violation {
    id: string;
    kind: ViolationKind;
    rule: string;
    severity: string;
    description: string;
    sheet: string | null;
    references: string[];
    items: { description: string; uuid: string | null; x: number | null; y: number | null }[];
}

export interface DesignChecksResult {
    checksId: string;
    status: string;
    commit: string;
    kicadVersion: string;
    /** The kinds that have a report. */
    kinds: CheckKind[];
    /** Per kind, `job` or `release`. */
    sources: Record<string, string>;
    error: string | null;
    summary: { byRule: CheckRule[] };
    matched: number;
    violations: Violation[];
}

/** In the order they are listed, with the color of their filter; excluded violations only show when asked for. */
export const SEVERITIES = [
    { id: "error", label: "Errors", on: "bg-destructive text-destructive-foreground hover:bg-destructive/90" },
    { id: "warning", label: "Warnings", on: "bg-warning text-warning-foreground hover:bg-warning/90" },
    { id: "exclusion", label: "Excluded", on: "bg-muted-foreground text-background hover:bg-muted-foreground/90" },
] as const;
export const SHOWN_SEVERITIES: ReadonlySet<string> = new Set(["error", "warning"]);

const RUNNING = new Set(["queued", "running", "retry_wait", "cancel_requested"]);

export const checksRunning = (checks: DesignChecksResult) => RUNNING.has(checks.status);

const checksUrl = (projectId: string) => `/api/projects/${projectId}/design/checks`;

/** The checks of a revision, or `null` when none have run. */
export async function readChecks(
    projectId: string, commit: string | null, filters: Record<string, string>, signal: AbortSignal,
): Promise<DesignChecksResult | null> {
    const query = new URLSearchParams({ ...(commit && { revision: commit }), ...filters });
    try {
        const { data } = await fetchDesignJson<DesignChecksResult>(
            `${checksUrl(projectId)}?${query}`, { signal }, { fallbackError: "Failed to load the design checks" },
        );
        return data;
    } catch (error) {
        if (error instanceof ApiHttpError && error.code === "checks-not-run") return null;
        throw error;
    }
}

export async function startChecks(projectId: string, commit: string | null): Promise<void> {
    await fetchDesignJson(
        checksUrl(projectId),
        { method: "POST", body: JSON.stringify({ revision: commit }) },
        { fallbackError: "Could not start the design checks" },
    );
}

/** KiCad's name of a rule or constraint, as words. */
export function ruleName(name: string): string {
    const words = name.replaceAll("_", " ");
    return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The rules a kind's report broke: those with errors first, those with only excluded violations last. */
export function rulesOf(checks: DesignChecksResult, kind: CheckKind): CheckRule[] {
    const weight = ({ bySeverity }: CheckRule) => (bySeverity.error ? 2 : bySeverity.warning ? 1 : 0);
    return checks.summary.byRule
        .filter((rule) => (rule.kind === "erc") === (kind === "erc"))
        .sort((left, right) => weight(right) - weight(left) || right.count - left.count);
}

export function totals(rules: CheckRule[]): Severities {
    const sum: Severities = {};
    for (const { bySeverity } of rules) {
        for (const [severity, count] of Object.entries(bySeverity)) sum[severity] = (sum[severity] ?? 0) + count;
    }
    return sum;
}
