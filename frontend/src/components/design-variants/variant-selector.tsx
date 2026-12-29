/**
 * The toolbar's native design-variant selector (VAR-14). Purely presentational:
 * the caller owns the URL, the catalog and the resolution, so nothing here
 * mirrors them into state.
 */

import { useId } from "react";

import { Button } from "@/components/ui/button";
import { OptionSelect } from "@/components/ui/option-select";
import type { AssemblyCatalogEntry } from "@/types/prism-selection";

import {
    variantSelectionNotice,
    variantSelectorDisabled,
    type VariantSelectionResolution,
} from "./variant-selection";

export interface DesignVariantSelectorProps {
    resolution: VariantSelectionResolution;
    /** Everything the current revision's catalog offers, in catalog order. */
    variants: readonly AssemblyCatalogEntry[];
    /** Name to apply, or null for the default assembly. */
    onSelect: (name: string | null) => void;
    /** Offered when discovery failed; the notice keeps the reason visible. */
    onRetry?: () => void;
    /** The name the URL asked for, used to word the missing notice. */
    requested?: string | null;
}

const NOTICE_CLASS = "max-w-64 truncate text-xs text-muted-foreground";

export function DesignVariantSelector({
    resolution,
    variants,
    onSelect,
    onRetry,
    requested = null,
}: DesignVariantSelectorProps) {
    const selectId = useId();
    const noticeId = useId();
    const notice = variantSelectionNotice(resolution, requested);
    if (resolution.state === "empty") return null;
    const showControl = variants.length > 0 || resolution.state !== "missing";

    return (
        <div className="flex items-center gap-2">
            {showControl && (
                <>
                    <label
                        htmlFor={selectId}
                        className="text-xs text-muted-foreground"
                    >
                        Variant
                    </label>
                    <OptionSelect
                        id={selectId}
                        size="sm"
                        className="max-w-56"
                        value={resolution.effective ?? ""}
                        options={[
                            { value: "", label: "Default" },
                            ...variants.map((variant) => ({
                                value: variant.name,
                                label: variant.name,
                                title: variant.description ?? undefined,
                            })),
                        ]}
                        disabled={variantSelectorDisabled(resolution)}
                        describedBy={notice ? noticeId : undefined}
                        onChange={(value) => onSelect(value === "" ? null : value)}
                    />
                </>
            )}
            {notice && (
                <span
                    id={noticeId}
                    role="status"
                    title={notice}
                    className={NOTICE_CLASS}
                >
                    {notice}
                </span>
            )}
            {resolution.state === "failed" && onRetry && (
                <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={onRetry}
                >
                    Retry
                </Button>
            )}
        </div>
    );
}
