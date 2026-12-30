import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { CircuitBoard, Cpu, Files, FileText } from "lucide-react";

import { ViewTab } from "@/components/view-tab";
import { ViewSwitch } from "@/components/ui/view-switch";
import { useHotkeys } from "@/hooks/use-hotkeys";
import { EcadViewerPair, type EcadView } from "@/lib/ecad-viewer";
import { useServerState } from "@/lib/server-state";
import type { User } from "@/types/auth";
import { LocalDocument } from "./local-document";
import { readLocalBoard, readLocalSchematic, type LocalDesign } from "./local-design";
import { LocalFileList } from "./local-file-list";
import type { LocalFiles } from "./local-files";
import { useLocalProbe } from "./use-local-probe";

const LocalBomView = lazy(() => import("./local-bom-view").then((module) => ({ default: module.LocalBomView })));

type Tab = EcadView | "bom" | "files";
const TABS = { sch: { label: "Schematic", icon: Cpu }, pcb: { label: "PCB", icon: CircuitBoard }, bom: { label: "BOM", icon: FileText }, files: { label: "Files", icon: Files } };

/** One design of the opened files. `openedKey` tells it apart from the same path in files opened before. */
export function LocalDesignView({ openedKey, opened, design, bomUser, picker }: {
    openedKey: number;
    opened: LocalFiles;
    design: LocalDesign;
    /** Who may check the BOM, null when this user may not. */
    bomUser: User | null;
    picker: ReactNode;
}) {
    const revisionKey = `local:${openedKey}:${design.path}`;
    // Kept only while it shows: nothing of a closed preview stays in memory.
    const schematic = useServerState(
        design.schematic ? ["local-schematic", revisionKey] : null, () => readLocalSchematic(opened, design), { retainMs: 0 },
    );
    const board = useServerState(
        design.board ? ["local-board", revisionKey] : null, () => readLocalBoard(opened, design), { retainMs: 0 },
    );
    const [tab, setTab] = useState<Tab>(design.schematic ? "sch" : "pcb");
    const [drawError, setDrawError] = useState<string | null>(null);
    const [viewers] = useState(() => new EcadViewerPair({
        onLoadError: (cause) => setDrawError(cause instanceof Error && cause.message ? cause.message : "unknown error"),
    }));
    useEffect(() => () => viewers.dispose(), [viewers]);
    const showInOther = useLocalProbe(viewers, revisionKey);

    const has = { sch: Boolean(design.schematic), pcb: Boolean(design.board), bom: bomUser !== null && Boolean(design.schematic), files: true };
    const shown = (["sch", "pcb", "bom", "files"] as const).filter((id) => has[id]);
    const select = (next: Tab) => {
        setTab(next);
        if (next === "sch" || next === "pcb") showInOther(next);
    };
    useHotkeys(shown.map((id, index) => ({ combo: String(index + 1), handler: () => select(id) })));

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b bg-muted/20 px-1.5 py-1">
                <ViewSwitch label="View">
                    {shown.map((id, index) => (
                        <ViewTab key={id} id={id} {...TABS[id]} shortcut={index + 1} active={tab === id} onSelect={() => select(id)} />
                    ))}
                </ViewSwitch>
                <div className="flex-1" />
                {picker}
            </div>
            {schematic.data && schematic.data.missing.length > 0 && (
                <p className="border-b px-3 py-1.5 text-xs text-warning">{`Sheets not found: ${schematic.data.missing.join(", ")}`}</p>
            )}
            {drawError && (
                <p role="alert" className="border-b px-3 py-1.5 text-xs text-destructive">{`Could not draw this design: ${drawError}`}</p>
            )}
            <div className="relative min-h-0 flex-1 overflow-hidden">
                {design.schematic && (
                    <LocalDocument viewer={viewers.sch} revisionKey={revisionKey} sources={schematic.data?.sources} error={schematic.error?.message ?? null} active={tab === "sch"} />
                )}
                {design.board && (
                    <LocalDocument viewer={viewers.pcb} revisionKey={revisionKey} sources={board.data} error={board.error?.message ?? null} active={tab === "pcb"} />
                )}
                {tab === "bom" && schematic.data && bomUser && (
                    <Suspense fallback={null}><LocalBomView sources={schematic.data.sources} user={bomUser} /></Suspense>
                )}
                {tab === "files" && <LocalFileList files={opened.files} />}
            </div>
        </div>
    );
}
