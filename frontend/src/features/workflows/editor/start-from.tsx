import { useState } from "react";
import { toast } from "sonner";

import { OptionSelect } from "@/components/ui/option-select";

import { uploadFile } from "../api";
import { freeName, NEW_NAME } from "../names";
import type { WorkflowDefinition, WorkflowList } from "../types";
import { Field } from "./field";
import { STARTERS } from "./starters";

/** Another workflow to begin a new one from. It takes the place of what is in the editor. */
export function StartFrom({ projectId, list, value, name, onStart }: {
    projectId: string;
    list: WorkflowList;
    /** The label of the one in the editor. */
    value: string;
    /** The name in the editor. One that somebody typed stays. */
    name: string;
    onStart: (label: string, definition: WorkflowDefinition) => void;
}) {
    const [busy, setBusy] = useState(false);
    const starters = STARTERS.filter(({ needs }) => !needs || list.commands.includes(needs));
    const nameFor = (label: string) => freeName(label === STARTERS[0].label ? NEW_NAME : label, list.workflows);

    const start = async (label: string) => {
        const starter = starters.find((one) => one.label === label);
        if (!starter || label === value) return;
        setBusy(true);
        try {
            const uploaded = await Promise.all(
                Object.entries(starter.files ?? {}).map(([file, text]) => uploadFile(projectId, new File([text], file))),
            );
            const made = starter.make(name === nameFor(value) ? nameFor(label) : name);
            onStart(label, { ...made, files: uploaded.map((file) => ({ name: file.name, sha256: file.sha256 })) });
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not start the workflow");
        } finally {
            setBusy(false);
        }
    };

    return (
        <Field label="Start from">
            {({ id }) => (
                <OptionSelect
                    id={id} className="w-full" disabled={busy} value={value}
                    options={starters.map(({ label }) => ({ value: label, label }))} onChange={(label) => void start(label)}
                />
            )}
        </Field>
    );
}
