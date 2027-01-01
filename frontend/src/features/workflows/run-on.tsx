import { listProjectCommits } from "@/components/release-studio/api";
import { OptionSelect } from "@/components/ui/option-select";
import { useServerState } from "@/lib/server-state";

/** The branch the page shows. */
export interface RunBranch {
    name: string;
    ref: string;
    is_current: boolean;
    commit: string;
}

/** Where the workflows run: a branch, or null for what Prism has checked out, and one commit of it. */
export interface RunOn {
    branch: RunBranch | null;
    /** Null for the latest one. */
    commit: string | null;
}

/** What a run sends. The server takes the checkout's latest commit when it gets nothing. */
export const sentRevision = ({ branch, commit }: RunOn): { branch?: string; commit?: string } => ({
    ...(branch && !branch.is_current && { branch: branch.name }),
    ...(commit && commit !== branch?.commit && { commit }),
});

/** The commit to read the variants from, or undefined for the checkout's. */
export const readAt = ({ branch, commit }: RunOn): string | undefined =>
    commit ?? (branch && !branch.is_current ? branch.commit : undefined);

/** The commits of the branch, newest first, after the latest one whichever it is when the run starts. */
export function CommitSelect({ projectId, id, size, className, on, onChange }: {
    projectId: string;
    id?: string;
    size?: "sm";
    className?: string;
    on: RunOn;
    onChange: (commit: string | null) => void;
}) {
    const ref = on.branch?.ref;
    const commits = useServerState(["project", projectId, "workflow-commits", ref ?? ""], () => listProjectCommits(projectId, 100, ref));
    const listed = (commits.data ?? []).map((item) => ({ value: item.full_hash, label: `${item.hash} ${item.message.split("\n", 1)[0]}` }));
    const chosen = on.commit ?? "";
    return (
        <OptionSelect
            id={id}
            label={id ? undefined : "Commit"}
            size={size}
            className={className}
            value={chosen}
            options={[
                { value: "", label: "Latest commit" },
                // Older than the ones listed, or of another branch.
                ...(chosen && !listed.some(({ value }) => value === chosen) ? [{ value: chosen, label: chosen.slice(0, 7) }] : []),
                ...listed,
            ]}
            onChange={(next) => onChange(next || null)}
        />
    );
}
