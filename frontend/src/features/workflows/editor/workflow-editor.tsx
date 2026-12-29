import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, History } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Heading } from "@/components/ui/heading";

import { freeName } from "../names";
import type { WorkflowList } from "../types";
import { WorkflowRun } from "../workflow-run";
import { DetailsForm } from "./details-form";
import { destinationOf, newStep, replaceStep } from "./draft";
import { EditorNotes } from "./editor-notes";
import { FilesSection } from "./files-section";
import { OptionsSection } from "./options-section";
import { StepForm } from "./step-form";
import { StepList } from "./step-list";
import { TrySection } from "./try-section";
import { useEditor, type Editing } from "./use-editor";
import { VersionsDialog } from "./versions-dialog";

/** A workflow's steps, options and files, in place of the cards. Read-only for who can't change it. */
export function WorkflowEditor({ projectId, list, editing, onSaved, onClose }: {
    projectId: string;
    list: WorkflowList;
    editing: Editing;
    onSaved: () => Promise<void>;
    onClose: () => void;
}) {
    const editor = useEditor(projectId, editing, onSaved);
    const { workflow, draft, selected, problem, change } = editor;
    const [asked, setAsked] = useState<"leave" | "versions" | null>(null);
    const [trial, setTrial] = useState<{ job: string; active: boolean } | null>(null);
    const readOnly = workflow ? !workflow.can_edit : false;
    const step = selected === null ? undefined : draft.steps[selected];
    const separate = step && workflow?.origin === "prism" && destinationOf(step.command) !== null
        ? list.separate_steps[workflow.id]?.steps : undefined;

    return (
        <div>
            <div className="mb-4 flex min-h-8 items-center gap-2">
                <Button size="sm" variant="ghost" className="-ml-2.5" onClick={() => { if (editor.changed) setAsked("leave"); else onClose(); }}>
                    <ArrowLeft />
                    Workflows
                </Button>
                <Heading as="h2" level="section" className="min-w-0 flex-1 truncate">{draft.name}</Heading>
                {workflow && workflow.version > 0 && (
                    <Button size="icon-sm" variant="ghost" aria-label="Versions" title="Versions" onClick={() => setAsked("versions")}>
                        <History />
                    </Button>
                )}
                {!readOnly && (
                    <Button size="sm" disabled={editor.busy || (workflow !== null && !editor.changed)} onClick={() => void editor.save()}>Save</Button>
                )}
            </div>
            <EditorNotes
                editor={editor}
                onDuplicate={list.can_create ? () => editor.open({ workflow: null, definition: { ...draft, name: freeName(draft.name, list.workflows) } }) : undefined}
            />
            <div className="grid gap-6 lg:grid-cols-[12rem_minmax(0,1fr)_17rem]">
                <StepList
                    steps={draft.steps}
                    selected={selected}
                    readOnly={readOnly}
                    onSelect={editor.setSelected}
                    onAdd={() => change({ ...draft, steps: [...draft.steps, newStep(draft.steps)] }, draft.steps.length)}
                />
                <div className="min-w-0 space-y-6">
                    <fieldset disabled={readOnly} aria-label={step ? step.name : "Details"} className="grid min-w-0 gap-4">
                        {step && selected !== null ? (
                            <StepForm
                                definition={draft}
                                index={selected}
                                destinations={list.jobset?.destinations ?? []}
                                readOnly={readOnly}
                                problem={problem}
                                onChange={change}
                                onSeparateSteps={separate && !readOnly ? () => change(replaceStep(draft, selected, separate)) : undefined}
                            />
                        ) : (
                            <DetailsForm definition={draft} problem={problem} onChange={(fields) => change({ ...draft, ...fields })} />
                        )}
                    </fieldset>
                    {trial && (
                        <Shown key={trial.job}>
                            <WorkflowRun
                                projectId={projectId}
                                jobId={trial.job}
                                name={draft.name}
                                canRun
                                onEnd={() => setTrial({ ...trial, active: false })}
                            />
                        </Shown>
                    )}
                </div>
                <div className="grid content-start gap-5">
                    <OptionsSection definition={draft} readOnly={readOnly} problem={problem} onChange={change} />
                    <FilesSection
                        projectId={projectId}
                        workflow={workflow}
                        files={draft.files}
                        readOnly={readOnly}
                        onAdd={editor.addFile}
                        onRemove={(name) => change({ ...draft, files: draft.files.filter((file) => file.name !== name) })}
                    />
                    {list.can_create && (
                        <TrySection
                            projectId={projectId}
                            definition={draft}
                            startWith={workflow?.settings.options ?? {}}
                            busy={editor.busy || Boolean(trial?.active)}
                            onTry={(choices) => void editor.tryOut(choices, (job) => setTrial({ job, active: true }))}
                        />
                    )}
                </div>
            </div>
            <ConfirmDialog
                open={asked === "leave"}
                onOpenChange={(open) => { if (!open) setAsked(null); }}
                title="Discard your changes?"
                description={`${draft.name} has changes that aren't saved.`}
                confirmLabel="Discard"
                onConfirm={onClose}
            />
            {asked === "versions" && workflow && (
                <VersionsDialog
                    projectId={projectId}
                    workflow={workflow}
                    draft={draft}
                    readOnly={readOnly}
                    onOpen={(definition) => { change(definition, 0); setAsked(null); }}
                    onClose={() => setAsked(null)}
                />
            )}
        </div>
    );
}

/** Brings what just appeared below into view. */
function Shown({ children }: { children: ReactNode }) {
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => { box.current?.scrollIntoView?.({ block: "center", behavior: "smooth" }); }, []);
    return <div ref={box}>{children}</div>;
}
