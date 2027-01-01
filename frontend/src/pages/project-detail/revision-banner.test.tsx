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
            commitsBehind={3}
            onReset={() => undefined}
            {...selection}
        />,
    );
    return container.querySelector("span")?.textContent;
}

describe("RevisionBanner", () => {
    it.each(["overview", "history", "visualizers", "workflows", "assets", "documentation"])("names the commit that %s shows", (section) => {
        expect(banner(section)).toBe("Viewing commit 3f1c2a9(3 commits behind latest)");
    });

    it("says what a section works on when it is not the selected commit", () => {
        expect(banner("release-studio")).toBe("Release Studio builds the commit chosen in its Source step, not commit 3f1c2a9");
        expect(banner("supply")).toBe("Supply uses the project's latest BOM, not commit 3f1c2a9");
    });

    it("names the branch", () => {
        const branch = { commit: null, branchRef: "origin/rev-b", branchHash: "b2b2b2b", commitsBehind: 0 };
        expect(banner("workflows", branch)).toBe("Viewing branch origin/rev-b@ b2b2b2b");
        expect(banner("supply", branch)).toBe("Supply uses the project's latest BOM, not branch origin/rev-b");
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
