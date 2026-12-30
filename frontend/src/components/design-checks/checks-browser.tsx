import { useState } from "react";

import { Button } from "@/components/ui/button";
import { SEGMENT_GROUP, segmentItem } from "@/components/ui/studio-tabs";
import { cn } from "@/lib/utils";

import {
    rulesOf, SEVERITIES, SHOWN_SEVERITIES, totals,
    type CheckKind, type DesignChecksResult, type Violation,
} from "./check-data";
import { CheckRules } from "./check-rules";

/** ERC or DRC, by rule, with the severities the reader asked for: a bar of filters over the list, as the other lists have. */
export function ChecksBrowser({ projectId, checks, kind, onKind, selected, onShow }: {
    projectId: string;
    checks: DesignChecksResult;
    kind: CheckKind;
    /** Omit it where the page decides between ERC and DRC. */
    onKind?: (kind: CheckKind) => void;
    /** The violation on screen: its severity is shown, whatever the filters were. */
    selected?: Violation | null;
    /** The reader opened a violation. */
    onShow: (violation: Violation) => void;
}) {
    const [severities, setSeverities] = useState(SHOWN_SEVERITIES);
    const [last, setLast] = useState<string>();
    if (selected && selected.id !== last) {
        setLast(selected.id);
        if (!severities.has(selected.severity)) setSeverities(new Set([...severities, selected.severity]));
    }
    if (!checks.kinds.includes(kind)) return null;
    const rules = rulesOf(checks, kind);
    const counts = totals(rules);
    const all = Object.values(counts).reduce((sum, count) => sum + count, 0);
    const shown = Object.entries(counts).reduce((sum, [severity, count]) => sum + (severities.has(severity) ? count : 0), 0);

    const toggle = (severity: string) => {
        const next = new Set(severities);
        if (!next.delete(severity)) next.add(severity);
        setSeverities(next);
    };

    return (
        <section aria-label={kind.toUpperCase()} className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-card px-3 py-2">
                {!onKind && <h2 className="text-sm font-medium">{kind.toUpperCase()}</h2>}
                {onKind && checks.kinds.length > 1 && (
                    <div role="group" aria-label="Checks" className={SEGMENT_GROUP}>
                        {checks.kinds.map((item) => (
                            <button
                                key={item} type="button"
                                aria-pressed={item === kind} className={segmentItem(item === kind)} onClick={() => onKind(item)}
                            >
                                {item.toUpperCase()}
                            </button>
                        ))}
                    </div>
                )}
                {SEVERITIES.map(({ id, label, on }) => counts[id] > 0 && (
                    <Button
                        key={id} size="xs" variant={severities.has(id) ? "default" : "outline"}
                        className={cn(severities.has(id) && on)} aria-pressed={severities.has(id)} onClick={() => toggle(id)}
                    >
                        {label} {counts[id]}
                    </Button>
                ))}
            </div>
            <div className="themed-scrollbar min-h-0 flex-1 overflow-y-auto">
                <CheckRules
                    key={kind} projectId={projectId} checks={checks} rules={rules}
                    severities={severities} selected={selected ?? null} onShow={onShow}
                />
            </div>
            {all > 0 && (
                <p className="shrink-0 border-t bg-muted/20 px-3 py-2 text-xs tabular-nums text-muted-foreground" aria-live="polite">
                    {shown.toLocaleString()} of {all.toLocaleString()} violations
                </p>
            )}
        </section>
    );
}
