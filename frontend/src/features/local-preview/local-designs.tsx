import { useState } from "react";

import { LoadError } from "@/components/ui/load-error";
import { LoadingState } from "@/components/ui/loading-state";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useServerState } from "@/lib/server-state";
import type { User } from "@/types/auth";
import { findDesigns } from "./local-design";
import { LocalDesignView } from "./local-design-view";
import { LocalFileList } from "./local-file-list";
import type { LocalFiles } from "./local-files";

/** The designs in the opened files, one at a time. */
export function LocalDesigns({ openedKey, opened, bomUser, canPropose }: {
    openedKey: number;
    opened: LocalFiles;
    bomUser: User | null;
    canPropose: boolean;
}) {
    const { data: designs, error } = useServerState(["local-designs", openedKey], () => findDesigns(opened), { retainMs: 0 });
    const [chosen, setChosen] = useState<string | null>(null);
    if (error) return <LoadError error={error.message} className="m-6 w-auto" />;
    if (!designs) return <LoadingState label="Reading files" />;
    if (designs.length === 0) {
        return (
            <>
                <p role="alert" className="border-b px-4 py-3 text-sm text-warning">No schematic or board from KiCad 6 or later in these files.</p>
                <div className="min-h-0 flex-1"><LocalFileList files={opened.files} /></div>
            </>
        );
    }
    const design = designs.find(({ path }) => path === chosen) ?? designs[0];
    return (
        <LocalDesignView
            key={design.path}
            openedKey={openedKey}
            opened={opened}
            design={design}
            bomUser={bomUser}
            canPropose={canPropose}
            picker={designs.length > 1 && (
                <Select value={design.path} onValueChange={setChosen}>
                    <SelectTrigger size="sm" className="max-w-72" aria-label="Design"><SelectValue /></SelectTrigger>
                    <SelectContent>
                        {designs.map(({ path }) => <SelectItem key={path} value={path}>{path}</SelectItem>)}
                    </SelectContent>
                </Select>
            )}
        />
    );
}
