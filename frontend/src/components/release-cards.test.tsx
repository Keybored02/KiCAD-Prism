import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { forgetServerState } from "@/lib/server-state";
import { LatestRelease } from "@/pages/project-detail/latest-release";
import { HistoryViewer } from "./history-viewer";
import type { Release } from "./releases";

const api = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/api")>()),
    fetchJson: api.fetchJson,
}));

const RECORDED = "https://github.com/x/y/releases/tag/v1.0";
const tag = (name: string, hash: string): Release => ({
    tag: name, commit_hash: hash.repeat(7), full_hash: hash.repeat(40), date: "2026-03-01T10:00:00Z", message: "", build: null,
});
const HANDMADE = tag("v0.9", "b");
const PUBLISHED: Release = {
    ...tag("v1.0", "a"),
    build: {
        build_id: "build-1",
        published_by: "qa@example.com",
        published_at: "2026-03-01T10:00:00Z",
        forge_url: RECORDED,
        approvals: [
            { slot: "designer", actor: "designer@example.com", approved_at: "2026-02-28T10:00:00Z" },
            { slot: "qa", actor: "qa@example.com", approved_at: "2026-03-01T09:00:00Z" },
        ],
    },
};
const COMMIT = { hash: "ccccccc", full_hash: "c".repeat(40), author: "A", email: "", date: "2026-03-01T10:00:00Z", message: "Route the board" };

function serve(releases: Release[], forge: () => unknown = () => ({ releases: [] })) {
    api.fetchJson.mockImplementation(async (url: string) => {
        if (url.endsWith("/releases/forge")) return forge();
        return url.includes("/releases") ? { releases } : { commits: [COMMIT] };
    });
}

function openHistory(search = "?section=history&branch=main") {
    return render(
        <MemoryRouter initialEntries={[`/project/p1${search}`]}>
            <TooltipProvider>
                <HistoryViewer projectId="p1" onViewCommit={vi.fn()} onOpenVisualizer={vi.fn()} canCompareDiffs canComment={false} />
            </TooltipProvider>
        </MemoryRouter>,
    );
}

const askedForge = () => api.fetchJson.mock.calls.some(([url]) => String(url).endsWith("/releases/forge"));

afterEach(() => {
    forgetServerState(["project"]);
    vi.clearAllMocks();
});

describe("release cards", () => {
    it("open the build of a published release, with its approvals and its page", async () => {
        serve([PUBLISHED, HANDMADE], () => ({ releases: [{ tag: "v1.0", state: "present", url: `${RECORDED}-moved` }] }));
        openHistory();

        expect(await screen.findByRole("link", { name: "v1.0" }))
            .toHaveAttribute("href", "/project/p1?section=release-studio&branch=main&build=build-1&stage=outputs");
        expect(screen.getByText("Designer: designer@example.com")).toBeInTheDocument();
        expect(screen.getByText("QA: qa@example.com")).toBeInTheDocument();
        await waitFor(() => expect(screen.getByRole("link", { name: "Release page" })).toHaveAttribute("href", `${RECORDED}-moved`));

        expect(screen.getByText("v0.9")).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "v0.9" })).not.toBeInTheDocument();
        expect(screen.getAllByText("Git tag")).toHaveLength(1);
    });

    it("say when the release was deleted on GitHub or GitLab, and keep its build", async () => {
        serve([PUBLISHED], () => ({ releases: [{ tag: "v1.0", state: "deleted", url: "" }] }));
        openHistory();
        expect(await screen.findByText("Release page deleted")).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "Release page" })).not.toBeInTheDocument();
        expect(screen.getByRole("link", { name: "v1.0" })).toBeInTheDocument();
    });

    it.each([
        ["cannot tell", () => ({ releases: [{ tag: "v1.0", state: "unknown", url: RECORDED }] })],
        ["does not answer", () => { throw new Error("down"); }],
    ])("keep the recorded page when the check %s", async (_case, forge) => {
        serve([PUBLISHED], forge);
        openHistory();
        await screen.findByRole("link", { name: "v1.0" });
        await waitFor(() => expect(askedForge()).toBe(true));
        expect(await screen.findByRole("link", { name: "Release page" })).toHaveAttribute("href", RECORDED);
        expect(screen.queryByText("Release page deleted")).not.toBeInTheDocument();
    });

    it("do not ask GitHub or GitLab about tags made by hand", async () => {
        serve([HANDMADE]);
        openHistory();
        await screen.findByText("Git tag");
        expect(askedForge()).toBe(false);
    });
});

describe("Releases only", () => {
    it("hides the commits until a release is viewed in history", async () => {
        serve([HANDMADE]);
        openHistory();
        expect(await screen.findByText("Route the board")).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: "Releases only" }));
        expect(screen.queryByText("Route the board")).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Releases only" })).toHaveAttribute("aria-pressed", "true");

        fireEvent.click(screen.getByRole("button", { name: "View release v0.9 in history" }));
        expect(await screen.findByText("Route the board")).toBeInTheDocument();
    });

    it("still shows the commits of a project without releases", async () => {
        serve([]);
        openHistory("?section=history&releases=only");
        expect(await screen.findByText("Route the board")).toBeInTheDocument();
    });
});

describe("LatestRelease", () => {
    const open = (commit: string | null) => render(
        <MemoryRouter initialEntries={["/project/p1"]}><LatestRelease projectId="p1" commit={commit} /></MemoryRouter>,
    );

    it("skips the tags made by hand, and follows the revision", async () => {
        serve([tag("v1.1-test", "d"), PUBLISHED]);
        open("abc");
        expect(await screen.findByRole("link", { name: "v1.0" })).toHaveAttribute("href", "/project/p1?section=release-studio&build=build-1&stage=outputs");
        expect(String(api.fetchJson.mock.calls[0][0])).toContain("ref=abc");
    });

    it("shows nothing when nothing was published", async () => {
        serve([HANDMADE]);
        const { container } = open(null);
        await waitFor(() => expect(api.fetchJson).toHaveBeenCalled());
        expect(container).toBeEmptyDOMElement();
    });
});
