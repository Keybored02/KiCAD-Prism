import { expect, it } from "vitest";

import { localIndex } from "./local-index";
import { boardParts, schematicParts } from "./local-parts";

it("gives the selection panel every part of a schematic, also those not fitted", () => {
    const index = localIndex(schematicParts([{ filename: "a.kicad_sch", content: `(kicad_sch (uuid "top")
        (symbol (uuid "1") (property "Reference" "R1") (property "Value" "10k") (property "Footprint" "R_0402") (property "Mnf." "Acme"))
        (symbol (uuid "2") (dnp yes) (in_bom no) (property "Reference" "R2")))` }]));
    expect(index.components[index.indexes.componentByReference!.R1]).toMatchObject({
        reference: "R1", value: "10k", footprint: "R_0402", fields: { "Mnf.": "Acme", DNP: "No", "In BOM": "Yes" },
    });
    expect(index.components[index.indexes.componentByReference!.R2].fields).toMatchObject({ DNP: "Yes", "In BOM": "No" });
});

it("reads the parts of a board that has no schematic, from KiCad 6 as well", () => {
    const parts = boardParts([{ filename: "a.kicad_pcb", content: `(kicad_pcb
        (footprint "Lib:SOT-23" (attr smd dnp) (property "Reference" "Q1") (property "Value" "BC847"))
        (footprint "Lib:R_0402" (attr smd exclude_from_bom) (fp_text reference "R1" (at 0 0)) (fp_text value "10k" (at 0 0)) (fp_text user "note")))` }]);
    expect(parts.map(({ fields, ...part }) => ({ ...part, value: fields.get("Value"), footprint: fields.get("Footprint") }))).toEqual([
        { reference: "Q1", dnp: true, inBom: true, value: "BC847", footprint: "Lib:SOT-23" },
        { reference: "R1", dnp: false, inBom: false, value: "10k", footprint: "Lib:R_0402" },
    ]);
});
