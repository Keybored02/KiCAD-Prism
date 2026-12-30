import { expect, it } from "vitest";

import { parseTable } from "./delimited-text";

it.each([
    ["commas", "Ref,Value\r\nR1,10k\r\n", [["Ref", "Value"], ["R1", "10k"]]],
    ["semicolons, with a decimal comma", "Ref;X;Y\nR1;1,5;2,5", [["Ref", "X", "Y"], ["R1", "1,5", "2,5"]]],
    ["tabs", "Ref\tValue\nR1\t10k\n\n", [["Ref", "Value"], ["R1", "10k"]]],
    ["quoted cells", '"Ref","Note, long"\n"R1,R2","5"" wide\nand flat"', [["Ref", "Note, long"], ["R1,R2", '5" wide\nand flat']]],
    ["a missing last cell", "a,b\n1,", [["a", "b"], ["1", ""]]],
])("reads %s", (_name, text, rows) => {
    expect(parseTable(text)).toEqual(rows);
});

it.each(["", "one column\nonly"])("has no table for %j", (text) => {
    expect(parseTable(text)).toBeNull();
});
