import { describe, expect, it } from "vitest";

import { DEFINITION, stepOf } from "../fixtures.test-support";
import type { WorkflowKeep } from "../types";
import { changes } from "./changes";
import { destinationOf, freeId, missing, moveStep, newWorkflow, renameStep, replaceStep, withDestination } from "./draft";
import { inRelease, withInRelease } from "./labels";

const TWO = {
    ...DEFINITION,
    steps: [stepOf("panel", { name: "Panel" }), stepOf("zip", { command: "zip {out}/a.zip {steps.panel} ${steps.panel} {{steps.panel}} {steps.panels}" })],
};

describe("a draft", () => {
    it.each([["Panel for the fab!", "panel-for-the-fab"], ["  ", "step"], ["Zip", "zip-2"], ["é", "step"], ["a".repeat(80), "a".repeat(56)]])(
        "makes an id the server takes from %j", (name, id) => {
            expect(freeId(name, ["zip"], "step")).toBe(id);
            expect(id).toMatch(/^[a-z0-9][a-z0-9_-]{0,63}$/);
        });

    it("renames a step in the commands that use it, and nowhere else", () => {
        const { steps } = renameStep(TWO, 0, "Fab panel");
        expect(steps[0]).toMatchObject({ id: "fab-panel", name: "Fab panel" });
        expect(steps[1].command).toBe("zip {out}/a.zip {steps.fab-panel} ${steps.panel} {{steps.panel}} {steps.panels}");
        expect(renameStep(TWO, 0, "zip").steps[0].id).toBe("zip-2");
    });

    it("moves a step", () => {
        expect(moveStep(TWO, 0, 1).steps.map(({ id }) => id)).toEqual(["zip", "panel"]);
    });

    it("runs another destination of the jobset, and keeps what that one writes", () => {
        const step = stepOf("jobset", {
            command: "kicad-cli jobset run -f {jobset} --output 1a-b {project}", keep: [{ files: "a/**", to: "", domain: "assembly", replaces: "", attach: false }],
        });
        const bom = { files: "fab/bom.csv", to: "", domain: "assembly", replaces: "bom", attach: false } as const;
        expect(destinationOf(step.command)).toBe("1a-b");
        expect(destinationOf("kicad-cli pcb export step --output x.step {board}")).toBeNull();
        const fab = withDestination(step, { id: "2c", name: "Fab", files: "fab/**", sources: [bom] });
        expect(fab).toEqual({
            command: "kicad-cli jobset run -f {jobset} --output 2c {project}", keep: [bom, { files: "fab/**", to: "", domain: "assembly", replaces: "", attach: false }],
        });
        // Another destination takes the first one's BOM away.
        expect(withDestination({ ...step, ...fab }, { id: "3", name: "Docs", files: "**", sources: [] }).keep).toEqual([
            { files: "**", to: "", domain: "assembly", replaces: "", attach: false },
        ]);
    });

    it("knows what a file is in a release", () => {
        const file = { files: "*", to: "", domain: "assembly", replaces: "", attach: false } as const;
        const gerbers = withInRelease(file, "gerbers");
        expect([inRelease(file), inRelease(gerbers)]).toEqual(["assembly", "gerbers"]);
        expect(withInRelease(gerbers, "documentation")).toEqual({ ...file, domain: "documentation" });
        expect(withInRelease({ ...file, attach: true }, "gerbers").attach).toBe(false);
        const step = (keep: WorkflowKeep) => ({ ...TWO, steps: [stepOf("a", { keep: [keep] })] });
        expect(changes(step(file), step(gerbers))).toEqual([{ what: "a: files to keep", before: "* (Assembly file)", after: "* (Gerbers)" }]);
        expect(changes(step(file), step({ ...file, attach: true }))[0].after).toBe("* (Assembly file, attached)");
    });

    it("puts other steps in place of one without repeating an id", () => {
        const { steps } = replaceStep(TWO, 0, [stepOf("bom"), stepOf("zip")]);
        expect(steps.map(({ id }) => id)).toEqual(["bom", "zip-2", "zip"]);
    });

    it("finds what isn't filled in", () => {
        expect(missing(newWorkflow("Mine"))).toMatchObject({ step: "step", field: "command" });
        expect(missing({ ...TWO, name: " " })).toMatchObject({ field: "name" });
        expect(missing({ ...TWO, steps: [stepOf("a", { timeout_seconds: 0 })] })).toMatchObject({ step: "a", field: "timeout" });
        expect(missing(TWO)).toBeNull();
    });
});

describe("two versions", () => {
    it("differ by what was added, changed and removed", () => {
        const after = {
            ...TWO,
            save_to: "manufacturing" as const,
            steps: [{ ...TWO.steps[0], command: "kikit panelize" }],
            options: { cut: { type: "choice" as const, label: "Cuts", choices: [{ label: "V-cut", value: "v" }], default: "v" } },
        };
        expect(changes(TWO, TWO)).toEqual([]);
        expect(changes(TWO, after)).toEqual([
            { what: "Commit to", before: "Design outputs", after: "Manufacturing outputs" },
            { what: "Steps", before: "Panel, zip", after: "Panel" },
            { what: "Panel: command", before: "make panel", after: "kikit panelize" },
            { what: "zip: command", before: TWO.steps[1].command, after: undefined },
            { what: "zip: how it runs", before: "once, 120 s", after: undefined },
            { what: "Option Cuts", before: undefined, after: "V-cut = v (default)" },
        ]);
    });
});
