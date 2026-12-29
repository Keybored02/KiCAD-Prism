import type { WorkflowDefinition } from "../types";
import { newStep, newWorkflow } from "./draft";

/** Workflows to start from. Each runs as it is, with what the output container has. */
export const STARTERS: { label: string; make: (name: string) => WorkflowDefinition }[] = [
    { label: "Empty", make: (name) => newWorkflow(name) },
    {
        label: "Archive for the fab",
        make: (name) => newWorkflow(name, {
            description: "Gerbers and drill files in one zip",
            steps: [{
                ...newStep([]),
                id: "archive",
                name: "Archive",
                command: "python3 -m zipfile -c {out}/fab.zip {prism.gerbers} {prism.drill}",
                keep: [{ files: "fab.zip", to: "{name}-fab.zip", domain: "bare_board", replaces: "", attach: true }],
            }],
        }),
    },
];
