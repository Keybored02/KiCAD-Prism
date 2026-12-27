import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { fetchDesignJson } from "@/lib/api";
import { useServerState } from "@/lib/server-state";

import { ruleName } from "./check-data";

interface NetClass {
    name: string;
    clearance: number | null;
    track_width: number | null;
    via_diameter: number | null;
    via_drill: number | null;
    diff_pair_width: number | null;
    diff_pair_gap: number | null;
}

interface Rules {
    erc: {
        file: string | null;
        severities: Record<string, string>;
        pinConflicts: { pins: string[]; severity: string }[];
    };
    drc: {
        file: string | null;
        severities: Record<string, string>;
        constraints: Record<string, number | boolean>;
        netClasses: NetClass[];
        customFile: string | null;
        customRules: string | null;
    };
}

const SEVERITY_ORDER = ["error", "warning", "ignore"];
const BADGES: Record<string, "destructive" | "warning" | "outline"> = { error: "destructive", warning: "warning" };
const CLASS_COLUMNS = [
    ["clearance", "Clearance"], ["track_width", "Track"], ["via_diameter", "Via"],
    ["via_drill", "Via hole"], ["diff_pair_width", "Pair width"], ["diff_pair_gap", "Pair gap"],
] as const;
/** The one constraint that is a count. */
const COUNTED = "min_resolved_spokes";

// KiCad writes 0.1 as 0.09999999999999999.
const size = (value: number) => String(Number(value.toFixed(4)));

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

function constraintValue(name: string, value: number | boolean): string {
    if (typeof value === "boolean") return value ? "Yes" : "No";
    return name === COUNTED ? String(value) : `${size(value)} mm`;
}

/** The ERC and DRC rules in the project's files at a revision. KiCad edits them, Prism only shows them. */
export function ProjectRules({ projectId, commit }: { projectId: string; commit: string | null }) {
    const { data, error, loading } = useServerState(["project", projectId, "design-rules", commit], async (signal) => {
        const query = commit ? `?${new URLSearchParams({ revision: commit })}` : "";
        const read = await fetchDesignJson<Rules>(
            `/api/projects/${projectId}/design/checks/rules${query}`, { signal }, { fallbackError: "Failed to load the rules" },
        );
        return read.data;
    });
    if (error) return <p className="text-sm text-muted-foreground">Rules unavailable</p>;
    if (loading || !data) return <p className="text-sm text-muted-foreground">Loading rules...</p>;
    const { erc, drc } = data;
    const files = [...new Set([erc.file, drc.file])].filter((path) => path !== null);
    if (!files.length) return <p className="text-sm text-muted-foreground">This revision has no KiCad project file</p>;
    const constraints = Object.entries(drc.constraints);
    return (
        <div>
            <p className="pb-1 text-xs text-muted-foreground">
                Rules in {files.map(fileName).join(" and ")}. To change them, edit the project in KiCad.
            </p>
            <Group title="ERC severities" count={Object.keys(erc.severities).length}>
                <Severities rows={Object.entries(erc.severities)} />
            </Group>
            <Group title="ERC pin conflicts" count={erc.pinConflicts.length}>
                <Severities rows={erc.pinConflicts.map(({ pins, severity }) => [pins.join(" and "), severity])} />
            </Group>
            <Group title="DRC severities" count={Object.keys(drc.severities).length}>
                <Severities rows={Object.entries(drc.severities)} />
            </Group>
            <Group title="DRC constraints" count={constraints.length}>
                <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
                    {constraints.map(([name, value]) => (
                        <div key={name} className="flex justify-between gap-3">
                            <dt className="min-w-0 break-words text-muted-foreground">{ruleName(name)}</dt>
                            <dd className="shrink-0 tabular-nums">{constraintValue(name, value)}</dd>
                        </div>
                    ))}
                </dl>
            </Group>
            <Group title="Net classes" count={drc.netClasses.length}>
                <NetClasses classes={drc.netClasses} />
            </Group>
            {drc.customRules !== null && drc.customFile && (
                <Group title={`Custom rules, ${fileName(drc.customFile)}`}>
                    <pre className="themed-scrollbar max-h-80 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-xs">
                        {drc.customRules}
                    </pre>
                </Group>
            )}
        </div>
    );
}

/** A closed list; a group the files say nothing about is left out. */
function Group({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
    if (count === 0) return null;
    return (
        <Collapsible>
            <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" aria-hidden="true" />
                <span className="min-w-0 flex-1 break-words">{title}</span>
                {count !== undefined && <span className="pr-2 text-xs tabular-nums text-muted-foreground">{count}</span>}
            </CollapsibleTrigger>
            <CollapsibleContent className="pb-2 pl-6 pr-2">{children}</CollapsibleContent>
        </Collapsible>
    );
}

function Severities({ rows }: { rows: [name: string, severity: string][] }) {
    const ordered = [...rows].sort((left, right) => SEVERITY_ORDER.indexOf(left[1]) - SEVERITY_ORDER.indexOf(right[1]));
    return (
        <ul className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
            {ordered.map(([name, severity]) => (
                <li key={name} className="flex items-center justify-between gap-3">
                    <span className="min-w-0 break-words">{ruleName(name)}</span>
                    <Badge variant={BADGES[severity] ?? "outline"}>{severity}</Badge>
                </li>
            ))}
        </ul>
    );
}

function NetClasses({ classes }: { classes: NetClass[] }) {
    return (
        <div className="themed-scrollbar overflow-x-auto">
            <table className="w-full text-xs">
                <thead className="text-left text-muted-foreground">
                    <tr>
                        <th className="py-1 pr-3 font-medium">Class, mm</th>
                        {CLASS_COLUMNS.map(([key, label]) => <th key={key} className="py-1 pr-3 font-medium">{label}</th>)}
                    </tr>
                </thead>
                <tbody>
                    {classes.map((item) => (
                        <tr key={item.name} className="border-t">
                            <td className="py-1 pr-3">{item.name}</td>
                            {CLASS_COLUMNS.map(([key]) => {
                                const value = item[key];
                                return <td key={key} className="py-1 pr-3 tabular-nums">{value === null ? "" : size(value)}</td>;
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
