import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { withViewState } from "@/lib/prism-script-api";
import { useServerState } from "@/lib/server-state";
import { cn } from "@/lib/utils";

import { readChecks, type CheckRule, type DesignChecksResult, type Violation } from "./check-data";
import { CheckGroup } from "./check-group";
import { SeverityCounts } from "./severity-counts";
import { drawnOn, itemColor, violationTab, violationView } from "./violation-view";

const MAX_SHOWN = 500;

interface RuleProps {
    projectId: string;
    checks: DesignChecksResult;
    rule: CheckRule;
    severities: ReadonlySet<string>;
    /** The violation on screen. */
    selected: Violation | null;
    onShow: (violation: Violation) => void;
}

/** The violations of the severities asked for, by the rule they break. */
export function CheckRules({ rules, ...props }: Omit<RuleProps, "rule"> & { rules: CheckRule[] }) {
    if (!rules.length) return <p className="p-6 text-center text-sm text-muted-foreground">No violations</p>;
    const shown = rules.filter(({ bySeverity }) => Object.keys(bySeverity).some((severity) => props.severities.has(severity)));
    if (!shown.length) return <p className="p-6 text-center text-sm text-muted-foreground">No violations match the filters</p>;
    return shown.map((rule) => <Rule key={`${rule.kind}:${rule.rule}`} {...props} rule={rule} />);
}

function Rule(props: RuleProps) {
    const { rule, selected } = props;
    const holds = selected?.kind === rule.kind && selected.rule === rule.rule ? selected.id : null;
    const [open, setOpen] = useState(holds !== null);
    const [last, setLast] = useState(holds);
    if (holds !== last) {
        setLast(holds);
        if (holds) setOpen(true);
    }
    const name = rule.rule.replaceAll("_", " ");
    return (
        <CheckGroup
            open={open} onOpenChange={setOpen} sticky
            title={name.charAt(0).toUpperCase() + name.slice(1)}
            aside={<SeverityCounts rules={[rule]} severities={props.severities} />}
        >
            <Violations {...props} selected={holds ? selected : null} />
        </CheckGroup>
    );
}

function Violations({ projectId, checks, rule, severities, selected, onShow }: RuleProps) {
    // The API filters by one severity: ask for it when that is all there is to show.
    const wanted = Object.keys(rule.bySeverity).filter((severity) => severities.has(severity));
    const severity = wanted.length === 1 ? wanted[0] : "";
    const read = useServerState(
        ["project", projectId, "design-check-rule", checks.checksId, rule.kind, rule.rule, severity],
        (signal) => readChecks(
            projectId, checks.commit,
            { kind: rule.kind, rule: rule.rule, limit: String(MAX_SHOWN), ...(severity && { severity }) }, signal,
        ),
    );
    if (read.loading) return <Loader2 className="my-3 ml-9 size-4 animate-spin text-muted-foreground" role="status" aria-label="Loading violations" />;
    if (!read.data) return <p role="alert" className="py-2 pl-9 pr-3 text-sm text-destructive">{read.error?.message ?? "These checks are no longer stored"}</p>;
    const { matched, violations } = read.data;
    const listed = violations.filter((violation) => severities.has(violation.severity));
    if (selected && !listed.some(({ id }) => id === selected.id)) listed.unshift(selected);
    return (
        <ul className="text-sm">
            {listed.map((violation) => (
                <li key={violation.id} className="border-t">
                    <ViolationRow violation={violation} selected={violation.id === selected?.id} onShow={onShow} />
                </li>
            ))}
            {matched > violations.length && (
                <li className="border-t py-2 pl-9 pr-3 text-xs text-muted-foreground">The first {violations.length} of {matched}</li>
            )}
        </ul>
    );
}

/** One violation, which opens the Visualizers where it is. */
function ViolationRow({ violation, selected, onShow }: Pick<RuleProps, "onShow"> & { violation: Violation; selected: boolean }) {
    const [params] = useSearchParams();
    const link = useRef<HTMLAnchorElement>(null);
    useEffect(() => {
        if (selected) link.current?.scrollIntoView({ block: "nearest" });
    }, [selected]);
    const view = violationView(violation);
    const text = (
        <>
            <span className="min-w-0 flex-1">
                <span className="block break-words">{violation.description}</span>
                {violation.items.map((item, index) => {
                    const color = selected ? itemColor(violation, index) : undefined;
                    return (
                        <span key={`${index}:${item.uuid}`} className="block break-words text-xs text-muted-foreground">
                            {color && (
                                <span
                                    aria-hidden="true" style={{ backgroundColor: color }}
                                    className="mr-1.5 inline-block size-2 rounded-full border border-foreground/40"
                                />
                            )}
                            {item.description}
                        </span>
                    );
                })}
                {drawnOn(violation) !== violationTab(violation) && (
                    <span className="block text-xs text-muted-foreground">Not on the board, marked in Schematic</span>
                )}
            </span>
            {violation.severity === "exclusion" && <Badge variant="secondary">Excluded</Badge>}
        </>
    );
    if (!view) return <div className="flex items-center gap-2 py-2 pl-9 pr-3">{text}</div>;
    const commit = params.get("commit") ?? undefined;
    return (
        <Link
            ref={link}
            to={{ search: withViewState(params, { ...view, commit }).toString() }}
            onClick={() => onShow(violation)}
            title="Show in Visualizers"
            aria-current={selected ? "true" : undefined}
            className={cn(
                "flex scroll-mt-10 items-center gap-2 py-2 pl-9 pr-3 transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                selected && "border-l-2 border-primary bg-secondary pl-[2.125rem] hover:bg-secondary",
            )}
        >
            {text}
        </Link>
    );
}
