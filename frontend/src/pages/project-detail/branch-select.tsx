import { GitBranch } from "lucide-react";
import { OptionSelect } from "@/components/ui/option-select";


export interface ProjectBranch {
    name: string;
    ref: string;
    source: "local" | "remote" | string;
    is_current: boolean;
    hash: string;
    commit: string;
}

/**
 * The project's branches. `onChange` gets an empty ref for the default branch,
 * which is listed first, by name, and not again among the others.
 */
export function BranchSelect({ branches, selected, current, loading, error, onChange }: {
    branches: readonly ProjectBranch[];
    selected: ProjectBranch | null;
    current: ProjectBranch | null;
    loading: boolean;
    error: string | null;
    onChange: (ref: string) => void;
}) {
    return (
        <div className="hidden min-w-0 items-center gap-1.5 md:flex">
            <GitBranch className="h-3.5 w-3.5 text-muted-foreground" />
            <OptionSelect
                size="sm"
                className="max-w-[240px]"
                label="Branch"
                title={error || "Branch"}
                // An explicit ?branch= naming the default branch maps back to
                // the default entry, which stands for it.
                value={selected && selected.ref !== current?.ref ? selected.ref : ""}
                options={[
                    { value: "", label: loading ? "Loading branches…" : current?.name || "Current checkout" },
                    ...branches.flatMap((branch) => (branch.ref === current?.ref ? [] : [{ value: branch.ref, label: branch.name }])),
                ]}
                onChange={onChange}
                disabled={loading}
            />
        </div>
    );
}
