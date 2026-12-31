import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchJson } from "@/lib/api";
import { invalidateServerState } from "@/lib/server-state";
import { ProjectDetailPage } from "./ProjectDetailPage";

vi.mock("@/lib/api", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api")>();
    return {
        ...actual,
        fetchJson: vi.fn(),
        fetchApi: vi.fn(),
        readApiError: vi.fn(),
    };
});

vi.mock("@/components/markdown-content", () => ({ MarkdownContent: () => null }));
vi.mock("@/components/release-studio/ReleaseStudioPanel", () => ({ ReleaseStudioPanel: () => null }));
vi.mock("@/components/sim-studio/use-sim-studio-available", () => ({ useSimStudioAvailable: () => true }));
vi.mock("@/components/sim-studio/SimStudioPanel", () => ({
    SimStudioPanel: ({ headCommit }: { headCommit?: string }) => <div>studio at {headCommit}</div>,
}));
vi.mock("@/components/visualizer", () => ({
    Visualizer: ({ commit }: { commit: string | null }) => <div>viewer at {commit}</div>,
}));

const MAIN = { name: "main", ref: "main", source: "local", is_current: true, hash: "a1", commit: "a1" };
let BRANCHES: { branches: (typeof MAIN)[]; default_ref?: string } = { branches: [{ ...MAIN }] };

function branchRequests(): number {
    return vi.mocked(fetchJson).mock.calls.filter(([url]) => String(url).endsWith("/branches")).length;
}

function renderPage(path = "/project/p1") {
    return render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/project/:projectId" element={<ProjectDetailPage user={null} />} />
            </Routes>
        </MemoryRouter>,
    );
}

describe("ProjectDetailPage window.prism", () => {
    beforeEach(() => {
        vi.mocked(fetchJson).mockImplementation(async (input) => {
            const url = String(input);
            if (url.endsWith("/branches")) return BRANCHES;
            if (url.includes("/overview")) {
                return {
                    project: { id: "p1", name: "Board", description: "", path: "", last_modified: "" },
                    readme: null,
                };
            }
            throw new Error(`unrouted ${url}`);
        });
    });

    afterEach(() => {
        vi.mocked(fetchJson).mockReset();
        delete window.prism;
    });

    it("installs while the page is mounted, links the view and removes itself", async () => {
        const page = renderPage("/project/p1?section=visualizers&tab=pcb&sel=R1,U3");
        await screen.findAllByText("Board");

        expect(window.prism?.version).toBe("v1");
        expect(window.prism?.projectId).toBe("p1");
        expect(window.prism?.link()).toBe(
            `${window.location.origin}/project/p1?section=visualizers&tab=pcb&sel=R1%2CU3`,
        );

        await window.prism?.open({ tab: "sch" });
        await waitFor(() => {
            const url = new URL(window.prism!.link());
            expect(url.searchParams.get("tab")).toBe("sch");
            expect(url.searchParams.get("sel")).toBe("R1,U3");
        });

        page.unmount();
        expect(window.prism).toBeUndefined();
    });
});

describe("ProjectDetailPage branch polling", () => {
    beforeEach(() => {
        vi.mocked(fetchJson).mockImplementation(async (input) => {
            const url = String(input);
            if (url.endsWith("/branches")) return BRANCHES;
            if (url.includes("/overview")) {
                return {
                    project: { id: "p1", name: "Board", description: "", path: "", last_modified: "" },
                    readme: null,
                };
            }
            throw new Error(`unrouted ${url}`);
        });
    });

    afterEach(() => {
        vi.mocked(fetchJson).mockReset();
        BRANCHES = { branches: [{ ...MAIN }] };
    });

    it("keeps one branch poller across section switches", async () => {
        renderPage();
        await screen.findAllByText("Board");
        await waitFor(() => expect(branchRequests()).toBe(1));

        const workflows = screen.getAllByRole("button", { name: /Workflows/ })[0];
        fireEvent.click(workflows);
        await screen.findByRole("heading", { name: "Workflows" });
        const overview = screen.getAllByRole("button", { name: /Overview/ })[0];
        fireEvent.click(overview);
        await new Promise((resolve) => setTimeout(resolve, 20));

        expect(branchRequests()).toBe(1);
    });

    it("doesn't keep what was open in one section for the next", async () => {
        function Address() {
            return <output data-testid="address">{useLocation().search}</output>;
        }
        render(
            <MemoryRouter initialEntries={["/project/p1?section=release-studio&workflow=release&comment=c1"]}>
                <Routes>
                    <Route path="/project/:projectId" element={<><ProjectDetailPage user={null} /><Address /></>} />
                </Routes>
            </MemoryRouter>,
        );
        await screen.findAllByText("Board");
        fireEvent.click(screen.getAllByRole("button", { name: /Workflows/ })[0]);
        expect(screen.getByTestId("address")).toHaveTextContent(/^\?section=workflows$/);
    });

    it("opens the design for a link that names a comment and no section", async () => {
        renderPage("/project/p1?commit=a1&view=pcb&comment=c1");
        expect(await screen.findByText("viewer at a1")).toBeInTheDocument();
    });

    it("opens the imported branch and keeps the shared checkout branch selectable", async () => {
        BRANCHES = {
            branches: [MAIN, { ...MAIN, name: "board-b", ref: "origin/board-b", is_current: false, commit: "b2" }],
            default_ref: "origin/board-b",
        };
        renderPage("/project/p1?section=visualizers");
        expect(await screen.findByText("viewer at b2")).toBeInTheDocument();
        const branch = screen.getByRole("combobox", { name: "Branch" });
        expect(branch).toHaveTextContent("board-b");
        fireEvent.keyDown(branch, { key: "Enter" });
        expect(await screen.findAllByRole("option", { name: "board-b" })).toHaveLength(1);
        fireEvent.keyDown(screen.getByRole("option", { name: "main" }), { key: "Enter" });
        expect(await screen.findByText("viewer at a1")).toBeInTheDocument();
    });

    it.each([
        ["Return to Branch Head", "section=visualizers&tab=pcb&branch=main&commit=b2", "section=visualizers&tab=pcb&branch=main"],
        ["Return to Current Checkout", "section=visualizers&tab=pcb&commit=b2", "section=visualizers&tab=pcb"],
        ["Return to Current Checkout", "section=visualizers&branch=main", "section=visualizers"],
    ])("%s keeps the section and what is open in it", async (label, from, to) => {
        renderPage(`/project/p1?${from}`);
        fireEvent.click(await screen.findByRole("button", { name: label }));
        const params = (query: string) => Object.fromEntries(new URLSearchParams(query));
        await waitFor(() => expect(params(new URL(window.prism!.link()).search)).toEqual(params(to)));
    });

    it("keeps the visualizer on the commit it opened when the branch head moves", async () => {
        renderPage("/project/p1?section=visualizers");
        expect(await screen.findByText("viewer at a1")).toBeInTheDocument();

        BRANCHES = { branches: [{ ...MAIN, hash: "b2", commit: "b2" }] };
        await invalidateServerState(["project", "p1", "branches"]);

        const offer = await screen.findByRole("button", { name: /New revision available/ });
        expect(screen.getByText("viewer at a1")).toBeInTheDocument();
        fireEvent.click(offer);
        expect(await screen.findByText("viewer at b2")).toBeInTheDocument();
    });

    it("gives the simulation studio the resolved branch head, and a new one after it moves", async () => {
        renderPage("/project/p1?section=simulation-studio");
        expect(await screen.findByText("studio at a1")).toBeInTheDocument();

        BRANCHES = { branches: [{ ...MAIN, hash: "b2", commit: "b2" }] };
        await invalidateServerState(["project", "p1", "branches"]);

        expect(await screen.findByText("studio at b2")).toBeInTheDocument();
    });

    it("fetches overview once on initial open and stays up while reading a newer branch head", async () => {
        let release: () => void = () => undefined;
        const base = vi.mocked(fetchJson).getMockImplementation();
        vi.mocked(fetchJson).mockImplementation(async (input, ...rest) => {
            if (String(input).includes("/overview?commit=b2")) await new Promise<void>((resolve) => { release = resolve; });
            return base!(input, ...rest);
        });
        renderPage();
        await screen.findAllByText("Board");
        const initialOverviewCalls = vi.mocked(fetchJson).mock.calls.filter(([url]) => String(url).includes("/overview"));
        expect(initialOverviewCalls).toHaveLength(1);
        expect(String(initialOverviewCalls[0]?.[0])).toContain("/overview?commit=a1");

        BRANCHES = { branches: [{ ...MAIN, hash: "b2", commit: "b2" }] };
        await invalidateServerState(["project", "p1", "branches"]);
        await waitFor(() => expect(vi.mocked(fetchJson).mock.calls.some(([url]) => String(url).includes("/overview?commit=b2"))).toBe(true));
        expect(screen.queryByText("Loading...")).toBeNull();
        expect(screen.getAllByText("Board").length).toBeGreaterThan(0);
        release();
    });

    it("shows Loading instead of the previous project while switching projects before branches settle", async () => {
        let releaseP2Branches: () => void = () => undefined;
        vi.mocked(fetchJson).mockImplementation(async (input) => {
            const url = String(input);
            if (url === "/api/projects/p1/branches") return BRANCHES;
            if (url === "/api/projects/p2/branches") {
                await new Promise<void>((resolve) => { releaseP2Branches = resolve; });
                return BRANCHES;
            }
            if (url.includes("/projects/p1/overview")) {
                return {
                    project: { id: "p1", name: "Board One", description: "", path: "", last_modified: "" },
                    readme: null,
                };
            }
            if (url.includes("/projects/p2/overview")) {
                return {
                    project: { id: "p2", name: "Board Two", description: "", path: "", last_modified: "" },
                    readme: null,
                };
            }
            throw new Error(`unrouted ${url}`);
        });

        let nav!: (to: string) => void;
        function NavProbe() {
            const navigate = useNavigate();
            nav = navigate;
            return null;
        }

        render(
            <MemoryRouter initialEntries={["/project/p1"]}>
                <NavProbe />
                <Routes>
                    <Route path="/project/:projectId" element={<ProjectDetailPage user={null} />} />
                </Routes>
            </MemoryRouter>,
        );
        expect(await screen.findByRole("heading", { name: "Board One" })).toBeInTheDocument();

        act(() => nav("/project/p2"));
        expect(await screen.findByText("Loading...")).toBeInTheDocument();
        expect(screen.queryByRole("heading", { name: "Board One" })).toBeNull();

        releaseP2Branches();
        expect(await screen.findByRole("heading", { name: "Board Two" })).toBeInTheDocument();
    });
});
