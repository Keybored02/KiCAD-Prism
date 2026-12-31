import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { Box, CircuitBoard, Cpu, Files, FileText } from "lucide-react";

import { ViewTab } from "@/components/view-tab";
import { consumeElementEscape } from "@/components/viewer-modes";
import { ViewSwitch } from "@/components/ui/view-switch";
import { useHotkeys } from "@/hooks/use-hotkeys";
import { EcadViewerPair, type EcadView } from "@/lib/ecad-viewer";
import { useServerState } from "@/lib/server-state";
import type { User } from "@/types/auth";
import { LocalDocument } from "./local-document";
import { exportOf, readLocalBoard, readLocalSchematic, type LocalDesign } from "./local-design";
import { LocalFileList } from "./local-file-list";
import type { LocalFiles } from "./local-files";
import { localIndex } from "./local-index";
import { proposeLocalPart } from "./local-part-proposal";
import { boardParts, schematicParts } from "./local-parts";
import { LocalSelectionPanel } from "./local-selection-panel";
import { useLocalProbe } from "./use-local-probe";

const LocalBoard3d = lazy(() => import("./local-board-3d").then((module) => ({ default: module.LocalBoard3d })));
const LocalBomView = lazy(() => import("./local-bom-view").then((module) => ({ default: module.LocalBomView })));

type Tab = EcadView | "3d" | "bom" | "files";
const TABS = { sch: { label: "Schematic", icon: Cpu }, pcb: { label: "PCB", icon: CircuitBoard }, "3d": { label: "3D", icon: Box }, bom: { label: "BOM", icon: FileText }, files: { label: "Files", icon: Files } };

/** One design of the opened files. `openedKey` tells it apart from the same path in files opened before. */
export function LocalDesignView({ openedKey, opened, design, bomUser, canPropose, picker }: {
    openedKey: number;
    opened: LocalFiles;
    design: LocalDesign;
    /** Who may check the BOM, null when this user may not. */
    bomUser: User | null;
    /** Whether this user may propose parts to the library. */
    canPropose: boolean;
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
    const parts = useMemo(() => {
        if (design.schematic) return schematic.data ? schematicParts(schematic.data.sources) : null;
        return board.data ? boardParts(board.data) : null;
    }, [board.data, design.schematic, schematic.data]);
    const index = useMemo(() => parts && localIndex(parts), [parts]);
    const { selection, crossProbe, clear, showInOther } = useLocalProbe(viewers, revisionKey, index);
    const [panelWidth, setPanelWidth] = useState(0);
    // Making the 3D board takes a moment, so it waits until it is asked for, and then stays.
    const [asked3d, setAsked3d] = useState(false);

    const has = { sch: Boolean(design.schematic), pcb: Boolean(design.board), "3d": Boolean(design.board), bom: bomUser !== null && Boolean(design.schematic), files: true };
    const shown = (["sch", "pcb", "3d", "bom", "files"] as const).filter((id) => has[id]);
    const select = (next: Tab) => {
        setTab(next);
        if (next === "3d") setAsked3d(true);
        if (next === "sch" || next === "pcb") showInOther(next);
    };
    const escape = () => {
        const view = tab === "sch" || tab === "pcb" ? tab : null;
        // Insets and measuring end first, as in the Visualizers.
        if (view && consumeElementEscape(view, viewers.get(view).element)) return;
        clear();
    };
    const propose = async (reference: string) => {
        const part = parts?.find((entry) => entry.reference === reference);
        if (!part || !schematic.data) throw new Error(`${reference} is not in the schematic.`);
        return proposeLocalPart(opened, design, schematic.data.sources, part);
    };
    useHotkeys([...shown.map((id, at) => ({ combo: String(at + 1), handler: () => select(id) })), { combo: "Escape", handler: escape }]);

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b bg-muted/20 px-1.5 py-1">
                <ViewSwitch label="View">
                    {shown.map((id, at) => (
                        <ViewTab key={id} id={id} {...TABS[id]} shortcut={at + 1} active={tab === id} onSelect={() => select(id)} />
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
                    <LocalDocument viewer={viewers.sch} revisionKey={revisionKey} sources={schematic.data?.sources} error={schematic.error?.message ?? null} active={tab === "sch"} rightInset={panelWidth} />
                )}
                {design.board && (
                    <LocalDocument viewer={viewers.pcb} revisionKey={revisionKey} sources={board.data} error={board.error?.message ?? null} active={tab === "pcb"} rightInset={panelWidth} />
                )}
                {asked3d && board.data && (
                    <Suspense fallback={null}>
                        <LocalBoard3d
                            revisionKey={revisionKey} name={design.name} sources={board.data} exported={exportOf(opened, design)}
                            active={tab === "3d"} rightInset={panelWidth}
                            selection={selection} onSelect={crossProbe} onClear={clear}
                        />
                    </Suspense>
                )}
                {tab === "bom" && schematic.data && bomUser && (
                    <Suspense fallback={null}><LocalBomView sources={schematic.data.sources} user={bomUser} /></Suspense>
                )}
                {tab === "files" && <LocalFileList files={opened.files} />}
                <LocalSelectionPanel
                    viewers={viewers} view={tab === "bom" || tab === "files" ? null : tab} selection={selection} index={index}
                    propose={canPropose && design.schematic ? propose : null} onClear={clear} onWidth={setPanelWidth}
                />
            </div>
        </div>
    );
}
