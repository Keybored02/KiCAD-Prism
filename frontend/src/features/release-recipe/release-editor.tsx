import { useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Heading } from "@/components/ui/heading";
import { Label } from "@/components/ui/label";
import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { OptionSelect } from "@/components/ui/option-select";
import type { Workflow } from "@/features/workflows/types";
import { WorkflowIcon } from "@/features/workflows/workflow-icon";
import { formatDateTime } from "@/lib/format-date";
import { useServerState } from "@/lib/server-state";

import { readChoices, readRecipe, recipeKey, type RecipeChoices } from "./api";
import { RELEASE } from "./release";
import { ManufacturingFields } from "./manufacturing-fields";
import type { SavedRecipe } from "./types";
import { useRecipeEditor } from "./use-recipe-editor";
import { WorkflowChoices } from "./workflow-choices";

interface Props {
    projectId: string;
    workflows: readonly Workflow[];
    readOnly: boolean;
    onClose: () => void;
}

/** What the project's releases are made of, in place of the cards. */
export function ReleaseEditor(props: Props) {
    const { projectId, onClose } = props;
    const recipe = useServerState(recipeKey(projectId), (signal) => readRecipe(projectId, signal));
    const choices = useServerState([...recipeKey(projectId), "choices"], () => readChoices(projectId));
    const error = recipe.error ?? choices.error;
    if (recipe.data && choices.data) {
        return <Editor key={recipe.data.etag} {...props} saved={recipe.data} choices={choices.data} onReload={recipe.refresh} />;
    }
    return (
        <div className="flex h-full min-h-0 flex-col">
            <Header onBack={onClose} />
            <div className="p-4">
                {error
                    ? <LoadError error={error.message} onRetry={() => { void recipe.refresh(); void choices.refresh(); }} />
                    : <LoadingState label="Loading the release" />}
            </div>
        </div>
    );
}

function Editor({ projectId, workflows, readOnly, onClose, saved, choices, onReload }: Props & {
    saved: SavedRecipe;
    choices: RecipeChoices;
    onReload: () => Promise<void>;
}) {
    const editor = useRecipeEditor(projectId, saved, workflows, onReload);
    const [leaving, setLeaving] = useState(false);
    const fields = useRef<HTMLDivElement>(null);
    const disabled = readOnly || editor.busy;
    const save = () => {
        const inputs = fields.current?.querySelectorAll("input") ?? [];
        if ([...inputs].every((input) => input.reportValidity())) void editor.save();
    };
    return (
        <div className="flex h-full min-h-0 flex-col">
            <Header onBack={() => { if (editor.changed) setLeaving(true); else onClose(); }}>
                {saved.updated_at && (
                    <span className="truncate text-xs text-muted-foreground">
                        {[formatDateTime(saved.updated_at), saved.updated_by].filter(Boolean).join(" · ")}
                    </span>
                )}
                {!readOnly && <Button size="sm" disabled={!editor.canSave} onClick={save}>Save</Button>}
            </Header>
            <div className="themed-scrollbar min-h-0 flex-1 overflow-y-auto p-4">
                <div ref={fields} className="max-w-4xl space-y-8">
                    {editor.outdated && (
                        <Alert variant="destructive">
                            <AlertDescription>
                                Someone saved a newer version. Loading it discards your changes.
                                <Button size="sm" variant="outline" onClick={() => void onReload()}>Load the newer version</Button>
                            </AlertDescription>
                        </Alert>
                    )}
                    {editor.problem && <Alert variant="destructive"><AlertDescription>{editor.problem}</AlertDescription></Alert>}
                    <WorkflowChoices projectId={projectId} workflows={editor.workflows} disabled={disabled}>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <BomPreset
                                value={editor.bomPreset} madeBy={editor.workflows.bomFrom} presets={choices.presets} disabled={disabled}
                                onChange={editor.setBomPreset}
                            />
                        </div>
                    </WorkflowChoices>
                    <ManufacturingFields
                        projectId={projectId} manufacturing={editor.manufacturing} choices={choices} disabled={disabled}
                        impedanceCsv={editor.impedanceCsv} stackupName={editor.stackupName} stackupSaved={editor.stackupSaved}
                        onChange={editor.setManufacturing} onImpedanceCsv={editor.setImpedanceCsv} onStackup={editor.setStackup}
                    />
                </div>
            </div>
            <ConfirmDialog
                open={leaving}
                onOpenChange={setLeaving}
                title="Discard your changes?"
                description="The release has changes that aren't saved."
                confirmLabel="Discard"
                onConfirm={onClose}
            />
        </div>
    );
}

function Header({ onBack, children }: { onBack: () => void; children?: React.ReactNode }) {
    return (
        <header className="flex h-11 shrink-0 items-center gap-2 border-b px-2">
            <Button size="icon-sm" variant="ghost" aria-label="Back to workflows" title="Back to workflows" onClick={onBack}>
                <ArrowLeft />
            </Button>
            <WorkflowIcon definition={RELEASE} className="ml-1 h-4 w-4 shrink-0 text-muted-foreground" />
            <Heading as="h2" level="group" className="min-w-0 flex-1 truncate">{RELEASE.name}</Heading>
            {children}
        </header>
    );
}

/** The columns of the BOM that Prism writes. A workflow that makes the BOM chooses its own. */
function BomPreset({ value, madeBy, presets, disabled, onChange }: {
    value: string;
    madeBy: string;
    presets: RecipeChoices["presets"];
    disabled: boolean;
    onChange: (name: string) => void;
}) {
    const organization = new Set(presets.organization);
    const names = value && !presets.options.includes(value) ? [value, ...presets.options] : presets.options;
    return (
        <div className="space-y-2">
            <Label htmlFor="rs-bom-preset">BOM preset</Label>
            <OptionSelect
                id="rs-bom-preset"
                className="w-full"
                value={madeBy ? "" : value || presets.standard}
                placeholder={madeBy ? `Set by ${madeBy}` : "KiCad BOM preset"}
                disabled={disabled || Boolean(madeBy) || names.length === 0}
                options={names.map((name) => ({ value: name, label: organization.has(name) ? `${name} (organization)` : name }))}
                onChange={onChange}
            />
        </div>
    );
}
