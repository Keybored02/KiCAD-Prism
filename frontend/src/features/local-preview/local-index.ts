import type { PrismSemanticIndex, SemanticComponent } from "@/types/prism-selection";
import type { LocalPart } from "./local-parts";

const yesNo = (value: boolean) => (value ? "Yes" : "No");

/** The parts as the selection panel reads them. An imported project has them from the server. */
export function localIndex(parts: readonly LocalPart[]): PrismSemanticIndex {
    const components = parts.map(({ reference, fields, dnp, inBom }): SemanticComponent => ({
        componentUid: "",
        reference,
        value: fields.get("Value"),
        footprint: fields.get("Footprint"),
        fields: { ...Object.fromEntries(fields), DNP: yesNo(dnp), "In BOM": yesNo(inBom) },
    }));
    return {
        schema: "prism.semantic_index_a0",
        components,
        nets: [],
        terminals: [],
        indexes: { componentByReference: Object.fromEntries(components.map(({ reference }, index) => [reference, index])) },
    };
}
