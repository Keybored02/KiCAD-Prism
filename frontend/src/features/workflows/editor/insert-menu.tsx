import { Fragment } from "react";
import { Braces } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import type { WorkflowDefinition } from "../types";

type Entries = [placeholder: string, meaning: string][];

/** What a command may use at step `index`. */
function groups({ steps, options }: WorkflowDefinition, index: number, hasJobset: boolean): [string, Entries][] {
    const all: [string, Entries][] = [
        ["Project", [
            ["board", "Board"], ["schematic", "Schematic"], ["project", "Project file"], ["project_dir", "Project folder"],
            ...(hasJobset ? [["jobset", "KiCad jobset"]] as Entries : []),
        ]],
        ["Made by Prism", [
            ["prism.gerbers", "Gerbers"], ["prism.drill", "Drill files"], ["prism.bom", "BOM"], ["prism.positions", "Positions"],
        ]],
        ["Earlier steps", steps.slice(0, index).map((step) => [`steps.${step.id}`, step.name])],
        ["Options", Object.entries(options).map(([key, option]) => [`option.${key}`, option.label])],
        ["Folders", [["out", "This step's files"], ["files", "Uploaded files"]]],
        ["Run", [
            ["name", "Project name"], ["variant", "Variant"], ["revision", "Revision"], ["commit", "Commit"], ["date", "Date"],
        ]],
    ];
    return all.filter(([, entries]) => entries.length > 0);
}

/** Adds a file, folder or value of the run to a command. */
export function InsertMenu({ definition, index, hasJobset, onInsert, onClosed }: {
    definition: WorkflowDefinition;
    index: number;
    hasJobset: boolean;
    onInsert: (placeholder: string) => void;
    /** The menu closed, and gives the focus to whoever this moves it to. */
    onClosed: () => void;
}) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button type="button" size="sm" variant="ghost">
                    <Braces />
                    Insert
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
                align="end"
                className="max-h-80 w-72"
                onCloseAutoFocus={(event) => { event.preventDefault(); onClosed(); }}
            >
                {groups(definition, index, hasJobset).map(([title, entries]) => (
                    <Fragment key={title}>
                        <DropdownMenuLabel>{title}</DropdownMenuLabel>
                        {entries.map(([placeholder, meaning]) => (
                            <DropdownMenuItem key={placeholder} onSelect={() => onInsert(`{${placeholder}}`)}>
                                <span className="min-w-0 flex-1 truncate">{meaning}</span>
                                <span className="font-mono text-xs text-muted-foreground">{`{${placeholder}}`}</span>
                            </DropdownMenuItem>
                        ))}
                    </Fragment>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
