import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { LibraryRow, ProposeButton } from "@/features/library-usage/catalog-presence-row";

/** Proposes the selected part to the library. Only then does Prism receive it. */
export function LocalLibraryRow({ reference, propose }: {
    reference: string;
    /** Gives the id of the import that holds the proposal. */
    propose: () => Promise<string>;
}) {
    const [proposing, setProposing] = useState(false);
    const [imports, setImports] = useState<Record<string, string>>({});
    const proposed = imports[reference];
    const send = async () => {
        setProposing(true);
        try {
            const id = await propose();
            setImports((current) => ({ ...current, [reference]: id }));
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not propose this part");
        } finally {
            setProposing(false);
        }
    };
    return (
        <LibraryRow detail={<p className="mt-1 pl-6 text-xs text-muted-foreground">{proposed ? "Waiting for review in Import Center." : "Only this part is sent."}</p>}>
            {proposed ? (
                <Button asChild size="sm" variant="outline">
                    <Link to={`/?section=library-manager&libraryView=imports&session=${encodeURIComponent(proposed)}`}>Open</Link>
                </Button>
            ) : <ProposeButton label="Propose part" proposing={proposing} onPropose={() => void send()} />}
        </LibraryRow>
    );
}
