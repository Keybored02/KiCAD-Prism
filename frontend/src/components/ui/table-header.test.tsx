import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Heading } from "./heading";
import { TableHead, TableHeader } from "./table-header";

describe("TableHeader", () => {
    it("names the columns and lines up a number's name with the numbers", () => {
        render(
            <table>
                <TableHeader variant="sticky">
                    <TableHead className="px-2">Part</TableHead>
                    <TableHead numeric aria-sort="ascending">Stock</TableHead>
                </TableHeader>
            </table>,
        );
        expect(screen.getByRole("columnheader", { name: "Part" })).not.toHaveClass("text-right");
        const stock = screen.getByRole("columnheader", { name: "Stock" });
        expect(stock).toHaveClass("text-right");
        expect(stock).toHaveAttribute("scope", "col");
        expect(stock).toHaveAttribute("aria-sort", "ascending");
    });
});

describe("Heading", () => {
    it("keeps its look apart from its place in the outline", () => {
        render(<Heading as="h2" level="group" className="truncate">Folders</Heading>);
        expect(screen.getByRole("heading", { level: 2, name: "Folders" })).toHaveClass("text-sm", "font-semibold", "truncate");
    });
});
