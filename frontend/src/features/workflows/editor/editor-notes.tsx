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
        <div className="mb-4 grid gap-2 empty:hidden">
            {workflow?.shared && !workflow.can_edit && onDuplicate && (
                <Alert variant="info">
                    <AlertDescription>
                        Shared by an administrator. To change its steps in this project, duplicate it.
                        <Button size="sm" variant="outline" onClick={onDuplicate}>Duplicate</Button>
                    </AlertDescription>
                </Alert>
            )}
            {workflow?.shared && workflow.can_edit && (
                <Alert variant="warning">
                    <AlertDescription>
                        Changes reach every project.{count > 0 && ` ${count} ${count === 1 ? "has" : "have"} options of their own for it.`}
                    </AlertDescription>
                </Alert>
            )}
            {outdated && (
                <Alert variant="destructive">
                    <AlertDescription>
                        Someone saved a newer version. Loading it discards your changes.
                        <Button size="sm" variant="outline" onClick={() => void editor.reload()}>Load the newer version</Button>
                    </AlertDescription>
                </Alert>
            )}
            {beside && <Alert variant="destructive"><AlertDescription>{beside}</AlertDescription></Alert>}
        </div>
    );
}
