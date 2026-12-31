import type { WorkflowDefinition, WorkflowKeep, WorkflowStep } from "../types";
import mouseBites from "../starters/mouse-bites.json?raw";
import panelDrc from "../starters/panel_drc.py?raw";
import vcuts from "../starters/vcuts.json?raw";
import { newStep, newWorkflow } from "./draft";

export interface Starter {
    label: string;
    make: (name: string) => WorkflowDefinition;
    /** The files its commands need, by name. */
    files?: Record<string, string>;
    /** The command of the plugin it needs. */
    needs?: string;
}

/** A board of many copies takes KiKit and KiCad more than the two minutes of an ordinary step. */
const PANEL_SECONDS = 900;
const PANEL = "{steps.panel}/panel.kicad_pcb";

const step = (id: string, name: string, command: string, keep: Partial<WorkflowKeep>, fields: Partial<WorkflowStep> = {}): WorkflowStep => ({
    ...newStep([]), id, name, command,
    keep: [{ files: "*", to: "", domain: "bare_board", replaces: "", attach: false, ...keep }],
    ...fields,
});

/** Workflows to start from. One that needs a plugin is offered once an administrator has installed it. */
export const STARTERS: Starter[] = [
    { label: "Empty", make: (name) => newWorkflow(name) },
    {
        label: "Archive for the fab",
        make: (name) => newWorkflow(name, {
            description: "Gerbers and drill files in one zip",
            icon: "archive",
            steps: [step(
                "archive", "Archive", "python3 -m zipfile -c {out}/fab.zip {prism.gerbers} {prism.drill}",
                { files: "fab.zip", to: "{name}-fab.zip", attach: true },
            )],
        }),
    },
    {
        label: "Interactive BOM",
        needs: "generate_interactive_bom",
        make: (name) => newWorkflow(name, {
            description: "A page that shows where each part goes",
            icon: "map-pin",
            steps: [step(
                "bom", "Interactive BOM", "generate_interactive_bom --no-browser --dest-dir {out} --name-format bom {board}",
                { files: "bom.html", to: "{name}-interactive-bom.html", domain: "assembly" },
            )],
        }),
    },
    {
        label: "KiKit panel",
        needs: "kikit",
        files: { "vcuts.json": vcuts, "mouse-bites.json": mouseBites, "panel_drc.py": panelDrc },
        make: (name) => newWorkflow(name, {
            description: "Copies of the board on a panel, its Gerbers and its DRC",
            icon: "grid-2x2",
            options: {
                rows: { type: "number", label: "Rows", minimum: 1, maximum: 20, default: 2 },
                columns: { type: "number", label: "Columns", minimum: 1, maximum: 20, default: 2 },
                space: { type: "number", label: "Space between boards (mm)", minimum: 0, maximum: 50, default: 2 },
                separate: {
                    type: "choice", label: "Separate boards with", default: "vcuts",
                    choices: [{ label: "V-cuts", value: "vcuts" }, { label: "Mouse bites", value: "mouse-bites" }],
                },
                rails: { type: "switch", label: "Rails above and below", value: "--framing=railstb; width: 5mm; space: 2mm", default: false },
            },
            steps: [
                step(
                    "panel", "Panel",
                    "kikit panelize --preset '{files}/{option.separate}.json' --layout 'grid; rows: {option.rows}; cols: {option.columns}; space: {option.space}mm' "
                        + "{option.rails} {board} {out}/panel.kicad_pcb",
                    { files: "panel.kicad_pcb", to: "Panel/{name}-panel.kicad_pcb" }, { timeout_seconds: PANEL_SECONDS },
                ),
                step("gerbers", "Panel Gerbers", `kicad-cli pcb export gerbers --output {out}/ ${PANEL}`, { to: "Panel/Gerbers/" }),
                step(
                    "drill", "Panel drill files", `kicad-cli pcb export drill --format excellon --excellon-units mm --output {out}/ ${PANEL}`,
                    { to: "Panel/Drill/" },
                ),
                step(
                    "archive", "Archive", "python3 -m zipfile -c {out}/panel.zip {steps.gerbers} {steps.drill}",
                    { files: "panel.zip", to: "Panel/{name}-panel.zip", attach: true },
                ),
                step(
                    "drc", "Panel DRC", `python3 {files}/panel_drc.py {board} ${PANEL} {option.rows}x{option.columns} {out}/drc.md`,
                    { files: "drc.md", to: "Panel/drc.md", domain: "documentation" }, { timeout_seconds: PANEL_SECONDS },
                ),
            ],
        }),
    },
];
