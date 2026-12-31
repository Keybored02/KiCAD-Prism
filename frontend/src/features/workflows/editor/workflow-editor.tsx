import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, History } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Heading } from "@/components/ui/heading";
import { ResizablePanel } from "@/components/ui/resizable-panel";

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

// Below lg the panels are above and below the step instead of beside it.
const PANEL = "max-lg:h-auto max-lg:!w-full max-lg:border-x-0 max-lg:[&>[role=separator]]:hidden";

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
        <div className="flex h-full min-h-0 flex-col">
            <header className="flex h-11 shrink-0 items-center gap-2 border-b px-2">
                <Button
                    size="icon-sm" variant="ghost" aria-label="Back to workflows" title="Back to workflows"
                    onClick={() => { if (editor.changed) setAsked("leave"); else onClose(); }}
                >
                    <ArrowLeft />
                </Button>
                <Heading as="h2" level="group" className="min-w-0 flex-1 truncate border-l pl-3">{draft.name}</Heading>
                {workflow && workflow.version > 0 && (
                    <Button size="icon-sm" variant="ghost" aria-label="Versions" title="Versions" onClick={() => setAsked("versions")}>
                        <History />
                    </Button>
                )}
                {!readOnly && (
                    <Button size="sm" disabled={editor.busy || (workflow !== null && !editor.changed)} onClick={() => void editor.save()}>Save</Button>
                )}
            </header>
            <div className="themed-scrollbar flex min-h-0 flex-1 flex-col max-lg:overflow-y-auto lg:flex-row">
                <ResizablePanel
                    side="left" storageKey="prism.workflows.stepsWidth" defaultWidth={208} minWidth={160} maxWidth={360}
                    className={`${PANEL} max-lg:border-b`} aria-label="Steps of the workflow"
                >
                    <div className="themed-scrollbar h-full overflow-y-auto p-2">
                        <StepList
                            steps={draft.steps}
                            selected={selected}
                            readOnly={readOnly}
                            onSelect={editor.setSelected}
                            onAdd={() => change({ ...draft, steps: [...draft.steps, newStep(draft.steps)] }, draft.steps.length)}
                        />
                    </div>
                </ResizablePanel>
                <div className="themed-scrollbar flex min-w-0 flex-1 flex-col gap-6 p-4 lg:overflow-y-auto">
                    <EditorNotes
                        editor={editor}
                        onDuplicate={list.can_create ? () => editor.open({ workflow: null, definition: { ...draft, name: freeName(draft.name, list.workflows) } }) : undefined}
                    />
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
                <ResizablePanel
                    side="right" storageKey="prism.workflows.optionsWidth" defaultWidth={296} minWidth={240} maxWidth={480}
                    className={`${PANEL} max-lg:border-t`} aria-label="Options, files and a try"
                >
                    <div className="themed-scrollbar grid content-start gap-5 overflow-y-auto p-4">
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
                </ResizablePanel>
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
