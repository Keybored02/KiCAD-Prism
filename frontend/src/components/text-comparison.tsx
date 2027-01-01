import { useMemo, useState } from "react";
import { ChevronsUpDown } from "lucide-react";

import { changedParts, diffLines, type DiffLine } from "@/lib/line-diff";
import { cn } from "@/lib/utils";

/** Unchanged lines to keep around a change, and to show at a time when asked for more. */
const AROUND = 3;
const MORE = 500;
/** More lines than this would make the page slow. */
const MAX_LINES = 10_000;

/** Lines to show, or how many unchanged ones are left out. `key` is where the stretch starts. */
interface Stretch {
    key: number;
    lines: DiffLine[];
    left: number;
}

/** The changes with a few lines around each. `opened` says how many more lines to show of a stretch. */
function stretches(lines: DiffLine[], opened: ReadonlyMap<number, number>): Stretch[] {
    const found: Stretch[] = [];
    let start = 0;
    while (start < lines.length) {
        const same = lines[start].kind === "same";
        let end = start;
        while (end < lines.length && (lines[end].kind === "same") === same) end += 1;
        const head = same && start > 0 ? AROUND : 0;
        const tail = same && end < lines.length ? AROUND : 0;
        const shown = head + (opened.get(start) ?? 0);
        const left = end - start - shown - tail;
        // One line takes the place of the button that hides it.
        if (!same || left <= 1) found.push({ key: start, lines: lines.slice(start, end), left: 0 });
        else {
            found.push({ key: start, lines: lines.slice(start, start + shown), left });
            found.push({ key: end - tail, lines: lines.slice(end - tail, end), left: 0 });
        }
        start = end;
    }
    return found;
}

const SIGN = { same: "", removed: "−", added: "+" };

function Line({ line }: { line: DiffLine }) {
    const { kind, text, other } = line;
    const parts = useMemo(() => other === undefined ? [{ text, changed: false }] : changedParts(text, other), [text, other]);
    const mark = kind === "added" ? "bg-success/30" : "bg-destructive/30";
    return (
        <tr className={cn(kind === "added" && "bg-success/10", kind === "removed" && "bg-destructive/10")}>
            <td className="select-none px-2 text-right align-top text-muted-foreground">{line.before}</td>
            <td className="select-none border-r px-2 text-right align-top text-muted-foreground">{line.after}</td>
            <td className={cn("select-none px-2 align-top", kind === "added" ? "text-success" : "text-destructive")}>
                {SIGN[kind]}
                {kind !== "same" && <span className="sr-only">{kind === "added" ? "Added" : "Removed"}</span>}
            </td>
            <td className="w-full whitespace-pre-wrap pr-3 align-top [overflow-wrap:anywhere]">
                {parts.map((part, index) => part.changed
                    // The parts of a line never move.
                    // react-doctor-disable-next-line react-doctor/no-array-index-as-key
                    ? <span key={index} className={cn("rounded-sm", mark)}>{part.text}</span>
                    : part.text)}
            </td>
        </tr>
    );
}

/** Two versions of a text, line by line. Stretches where nothing changed are folded. */
export function TextComparison({ before, after }: { before: string; after: string }) {
    const lines = useMemo(() => diffLines(before, after), [before, after]);
    const [opened, setOpened] = useState<ReadonlyMap<number, number>>(new Map());
    const shown = useMemo(() => stretches(lines, opened), [lines, opened]);
    const count = (kind: DiffLine["kind"]) => lines.filter((line) => line.kind === kind).length;
    const [added, removed] = [count("added"), count("removed")];
    if (added + removed === 0) return <p className="text-sm text-muted-foreground">The text is the same in both versions.</p>;

    let room = MAX_LINES;
    const rows = shown.map((stretch) => {
        const fitting = stretch.lines.slice(0, room);
        room -= fitting.length;
        return { ...stretch, lines: fitting };
    });
    return (
        <>
            <p className="text-sm text-muted-foreground">
                <span className="text-success">{added.toLocaleString("en-US")} added</span>
                {" · "}
                <span className="text-destructive">{removed.toLocaleString("en-US")} removed</span>
                {room <= 0 && ` · Only the first ${MAX_LINES.toLocaleString("en-US")} lines are shown`}
            </p>
            <div className="themed-scrollbar min-h-0 overflow-auto rounded-md border" tabIndex={0} role="region" aria-label="Changed lines">
                <table className="w-full border-separate border-spacing-0 font-mono text-xs leading-5">
                    <tbody>
                        {rows.flatMap(({ key, lines: fitting, left }) => [
                            ...fitting.map((line) => <Line key={`${line.before ?? ""}:${line.after ?? ""}`} line={line} />),
                            left > 0 && (
                                <tr key={`more:${key}`} className="bg-muted/40">
                                    <td colSpan={4} className="p-0">
                                        <button
                                            type="button"
                                            className="flex w-full items-center gap-2 px-3 py-1 text-left font-sans text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                            onClick={() => setOpened((current) => new Map(current).set(key, (current.get(key) ?? 0) + MORE))}
                                        >
                                            <ChevronsUpDown className="size-3.5" />
                                            {left.toLocaleString("en-US")} unchanged lines
                                        </button>
                                    </td>
                                </tr>
                            ),
                        ])}
                    </tbody>
                </table>
            </div>
        </>
    );
}
