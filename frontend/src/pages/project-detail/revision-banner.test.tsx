import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { availableSections, projectSection } from "./project-sections";
import { RevisionBanner } from "./revision-banner";

type Selection = Partial<Omit<Parameters<typeof RevisionBanner>[0], "section">>;

function banner(section: string, selection: Selection = {}) {
    const { container } = render(
        <RevisionBanner
            section={projectSection(section)}
            commit="3f1c2a9d00"
            branchRef={null}
            branchHash={null}
            checkoutBranch="main"
            onCheckout={false}
            commitsBehind={3}
            onReset={() => undefined}
            {...selection}
        />,
    );
    return container.querySelector("span")?.textContent;
}

describe("RevisionBanner", () => {
    it.each(["overview", "history", "visualizers", "assets", "documentation"])("names the commit that %s shows", (section) => {
        expect(banner(section)).toBe("Viewing commit 3f1c2a9(3 commits behind latest)");
    });

    it("says what a section works on when it is not the selected commit", () => {
        expect(banner("workflows")).toBe("Workflows runs on the checkout of main, not commit 3f1c2a9");
        expect(banner("workflows", { checkoutBranch: null })).toBe("Workflows runs on Prism's checkout, not commit 3f1c2a9");
        expect(banner("release-studio")).toBe("Release Studio builds the commit chosen in its Source step, not commit 3f1c2a9");
        expect(banner("supply")).toBe("Supply uses the project's latest BOM, not commit 3f1c2a9");
    });

    it("tells another branch from the one checked out", () => {
        const branch = { commit: null, branchRef: "origin/rev-b", branchHash: "b2b2b2b", commitsBehind: 0 };
        expect(banner("workflows", branch)).toBe("Workflows runs on the checkout of main, not branch origin/rev-b");
        expect(banner("workflows", { ...branch, branchRef: "origin/main", onCheckout: true }))
            .toBe("Viewing branch origin/main@ b2b2b2b");
    });
});

describe("project sections", () => {
    it("leaves out the sections a user does not have", () => {
        const ids = (...args: Parameters<typeof availableSections>) => availableSections(...args).map((section) => section.id);
        expect(ids("admin", true)).toEqual([
            "overview", "history", "visualizers", "review", "workflows", "release-studio", "simulation-studio", "supply", "assets", "documentation",
        ]);
        expect(ids("admin", false)).not.toContain("simulation-studio");
        expect(ids(null, true)).not.toContain("supply");
    });

    it("opens Overview for a section that does not exist", () => {
        expect(projectSection("nope").id).toBe("overview");
        expect(projectSection(null).id).toBe("overview");
        expect(projectSection("assets").id).toBe("assets");
    });
});
