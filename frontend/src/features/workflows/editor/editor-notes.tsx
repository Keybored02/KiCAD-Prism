import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";

import type { useEditor } from "./use-editor";

/** What to know before changing the workflow, and what stopped the last save. */
export function EditorNotes({ editor, onDuplicate }: {
    editor: ReturnType<typeof useEditor>;
    /** A copy that can be changed. Missing for who can't write one. */
    onDuplicate?: () => void;
}) {
    const { workflow, problem, outdated } = editor;
    const beside = problem && !problem.step && !problem.option && problem.field !== "name" ? problem.message : "";
    const count = workflow?.projects_using ?? 0;
    return (
        <div className="grid gap-2 empty:hidden">
            {workflow?.shared && !workflow.can_edit && onDuplicate && (
                <Alert variant="info">
                    <AlertDescription>
                        This workflow is shared. Duplicate it to change the steps.
                        <Button size="sm" variant="outline" onClick={onDuplicate}>Duplicate</Button>
                    </AlertDescription>
                </Alert>
            )}
            {workflow?.shared && workflow.can_edit && (
                <Alert variant="warning">
                    <AlertDescription>
                        Changes apply to every project.{count > 0 && ` ${count} ${count === 1 ? "project has its" : "projects have their"} own options.`}
                    </AlertDescription>
                </Alert>
            )}
            {outdated && (
                <Alert variant="destructive">
                    <AlertDescription>
                        There is a newer version. Loading it discards your changes.
                        <Button size="sm" variant="outline" onClick={() => void editor.reload()}>Load it</Button>
                    </AlertDescription>
                </Alert>
            )}
            {beside && <Alert variant="destructive"><AlertDescription>{beside}</AlertDescription></Alert>}
        </div>
    );
}
