import { describe, expect, it } from "vitest";

import type { Comment } from "@/types/comments";

import { comparisonThreadSelection, readReviewFilters, reviewListParams, reviewQuery, reviewThreadParams } from "./review-url";
import { threadExcerpt } from "./thread-excerpt";

const filters = { status: "all", scope: "comparison", commentClass: "task", severity: "major", author: "ada@prism.test", issue: "failed", source: "host" } as const;
const thread = (part: Partial<Comment>) => ({ id: "c1", context: "SCH", scope: "canvas", ...part }) as Comment;

describe("review URL", () => {
    it("reads back the filters it writes, and open threads for anything else", () => {
        const params = reviewListParams(new URLSearchParams("branch=main&comment=c9&base=a&compare=b"), filters);
        expect(readReviewFilters(params)).toEqual(filters);
        expect(Object.fromEntries(params)).toEqual({ branch: "main", section: "review", review: reviewQuery(filters) });
        expect(reviewQuery(readReviewFilters(new URLSearchParams("review=status%3Dold%26severity%3Dhuge")))).toBe("status=open");
    });

    it("opens a thread on the design at the revision of the page, without what another link framed", () => {
        const from = new URLSearchParams("section=history&commit=abc&base=a&compare=b&item=x&sel=R1&bbox=1,2,3,4");
        expect(Object.fromEntries(reviewThreadParams(from, thread({ context: "PCB" }), filters))).toEqual({
            section: "visualizers", tab: "pcb", commit: "abc", review: reviewQuery(filters), comment: "c1",
        });
    });

    it("opens a thread on a comparison in its two revisions", () => {
        const on = thread({ scope: "comparison", baseCommit: "a1", compareCommit: "b2", comparisonDomain: "PCB" });
        expect(Object.fromEntries(reviewThreadParams(new URLSearchParams("section=review"), on, filters))).toEqual({
            section: "history", base: "a1", compare: "b2", view: "semantic", diff: "pcb", review: reviewQuery(filters), comment: "c1",
        });
    });

    it("finds the change a comparison thread is about", () => {
        expect(comparisonThreadSelection(undefined)).toBeNull();
        expect(comparisonThreadSelection("part:100k")).toEqual({ kind: "group", id: "part:100k" });
        expect(comparisonThreadSelection("part:100k::instance:R12")).toEqual({ kind: "instance", id: "part:100k", reference: "R12" });
        expect(comparisonThreadSelection("part:100k::item:chg-1")).toEqual({ kind: "item", id: "chg-1" });
    });
});

describe("threadExcerpt", () => {
    it.each([
        ["\n\n## **Move** `J4` away\nmore", "Move J4 away"],
        ["> - see [the drawing](https://prism.test/a_b)", "see the drawing"],
        ["net_name and USB_D_P stay", "net_name and USB_D_P stay"],
        ["![](attachment:1)", "Attachment"],
        ["*Check* the 2 \\* 3 grid", "Check the 2 * 3 grid"],
    ])("shows %j as %j", (content, text) => {
        expect(threadExcerpt({ content, contentFormat: "md" })).toBe(text);
    });

    it("leaves plain text as it was written", () => {
        expect(threadExcerpt({ content: "**not** bold", contentFormat: "plain" })).toBe("**not** bold");
    });
});
