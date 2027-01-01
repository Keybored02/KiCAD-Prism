import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFINITION, listOf, stepOf, workflow } from "@/features/workflows/fixtures.test-support";
import type { RunOn } from "@/features/workflows/run-on";
import type { LastRun, Workflow } from "@/features/workflows/types";
import { fetchApi } from "@/lib/api";
import { forgetServerState } from "@/lib/server-state";
import { chooseOption } from "@/test/select";
import type { User } from "@/types/auth";
import { WorkflowsPanel } from "./workflows-panel";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/api", async (importOriginal) => {
    const real = await importOriginal<typeof import("@/lib/api")>();
    const fetchApi = vi.fn<typeof real.fetchApi>();
    const checked: typeof real.fetchChecked = async (input, init, fallback) => {
        const response = await fetchApi(input, init);
        if (!response.ok) throw await real.apiErrorFrom(response, fallback ?? "Request failed");
        return response;
    };
    return {
        ...real,
        fetchApi,
        fetchChecked: checked,
        fetchJson: async (input: string, init?: RequestInit, fallback?: string) => (await checked(input, init, fallback)).json(),
        fetchDesignJson: async (input: string) => ({ data: await (await checked(input)).json(), workingTreeDirty: false }),
    };
});

const PANEL = workflow("panel", { origin: "project" }, {
    name: "Panel",
    options: {
        columns: { type: "number", label: "Columns", minimum: 1, maximum: 9, default: 2 },
        frame: { type: "switch", label: "Frame", value: "--frame", default: false },
    },
    steps: [
        stepOf("panel", { name: "Panelize", runs: "variant" }),
        stepOf("render", { name: "Render", optional: true }),
    ],
});

const OLDER = "abc1234f".padEnd(40, "0");
const NEXT = { name: "next", ref: "origin/next", is_current: false, commit: "d".repeat(40) };

type Route = Record<string, unknown>;
let sent: { method: string; path: string; body: unknown; etag: string | null }[];

function serve(workflows: Workflow[], jobs: Route = {}, runs: LastRun[] = []) {
    vi.mocked(fetchApi).mockImplementation(async (input, init) => {
        const url = String(input);
        const path = url.replace(/^\/api\/(projects\/p1|jobs)\//, "");
        const method = init?.method ?? "GET";
        if (method !== "GET") {
            sent.push({
                method, path,
                body: init?.body instanceof FormData ? init.body.get("file") : init?.body ? JSON.parse(String(init.body)) : undefined,
                etag: new Headers(init?.headers).get("If-Match"),
            });
            if (init?.body instanceof FormData) return Response.json({ name: (init.body.get("file") as File).name, sha256: "a".repeat(64), size: 1 });
            return Response.json(path === "workflows" ? { job_id: "j1" } : path.endsWith("/commit") ? { job_id: "c1" } : workflows[0]);
        }
        if (path === "workflow-definitions") return Response.json(listOf(workflows));
        if (path === "workflow-runs") return Response.json(runs);
        if (path.startsWith("release-studio/")) return new Promise(() => undefined);
        if (path.startsWith("commits")) return Response.json({ commits: [{ hash: "abc1234", full_hash: OLDER, message: "Rev 1.1\n\nMore" }] });
        if (path.startsWith("variants")) return Response.json({ variants: [{ name: "Lite" }] });
        if (path.includes("/logs")) return Response.json({ lines: ["first", "second"] });
        return Response.json({ job_id: path, message: "", ...(jobs[path] as object) });
    });
}

const onCommit = vi.fn();
const show = (canRun = true, role = "designer", on: RunOn = { branch: null, commit: null }, waiting = false) =>
    render(<MemoryRouter><WorkflowsPanel projectId="p1" user={{ role } as User} canRun={canRun} on={on} onCommit={onCommit} waiting={waiting} /></MemoryRouter>);
const openMenu = async (name: string) =>
    fireEvent.keyDown(await screen.findByRole("button", { name: `Actions for ${name}` }), { key: "Enter" });
const choose = async (label: string) => fireEvent.click(await screen.findByRole("menuitem", { name: label }));
const closeMenu = () => fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
const items = () => screen.getAllByRole("menuitem").map((item) => item.textContent);
const pipeline = (...steps: object[]) => ({ jobs: [{ id: "workflow", name: "Panel", status: "in_progress", steps }] });

beforeEach(() => { sent = []; });
afterEach(() => { forgetServerState(["project"]); });

it("has the release first, with a page of its own", async () => {
    serve([workflow("design")]);
    show();
    const cards = await screen.findAllByRole("button", { name: /^(Release|Design Outputs)$/ });
    expect(cards.map((card) => card.textContent)).toEqual(["Release", "Design Outputs"]);
    fireEvent.click(cards[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Back to workflows" }));
    expect(await screen.findByRole("button", { name: "Design Outputs" })).toBeEnabled();
});

describe("running a workflow", () => {
    it("runs on the branch and the commit of the page", async () => {
        serve([workflow("design")], { j1: { status: "completed" } });
        const { unmount } = show(true, "designer", { branch: NEXT, commit: null });
        expect(await screen.findByText("next")).toBeInTheDocument();
        await chooseOption("Commit", "abc1234 Rev 1.1");
        expect(onCommit).toHaveBeenCalledWith(OLDER);
        fireEvent.click(await screen.findByRole("button", { name: "Design Outputs" }));
        await waitFor(() => expect(sent).toHaveLength(1));
        expect(sent[0].body).toEqual({ type: "design", branch: "next" });
        expect(fetchApi).toHaveBeenCalledWith(expect.stringContaining("&ref=origin%2Fnext"), undefined);
        unmount();

        show(true, "designer", { branch: { ...NEXT, is_current: true }, commit: OLDER });
        expect(await screen.findByText("The files of an older commit are kept for download.")).toBeInTheDocument();
        fireEvent.click(await screen.findByRole("button", { name: "Design Outputs" }));
        await waitFor(() => expect(sent).toHaveLength(2));
        expect(sent[1].body).toEqual({ type: "design", commit: OLDER });
    });

    it("reads the variants where it runs, and waits for the branches", async () => {
        serve([PANEL]);
        show(true, "designer", { branch: NEXT, commit: null }).unmount();
        show(true, "designer", { branch: NEXT, commit: null });
        fireEvent.click(await screen.findByRole("button", { name: "Panel" }));
        await screen.findByLabelText("Lite");
        expect(vi.mocked(fetchApi).mock.calls.map(([url]) => url)).toContain(`/api/projects/p1/variants?commit=${NEXT.commit}`);
        show(true, "designer", { branch: null, commit: null }, true);
        expect((await screen.findAllByRole("button", { name: "Panel" })).at(-1)).toBeDisabled();
    });

    it.each([["completed", "Completed"], ["failed", "Failed"], ["cancelled", "Cancelled"]])(
        "runs on a click and shows the log of a job without steps, %s", async (status, label) => {
            serve([workflow("design")], { j1: { status } });
            show();
            fireEvent.click(await screen.findByRole("button", { name: "Design Outputs" }));

            expect(await screen.findByText(label)).toBeInTheDocument();
            expect(sent).toEqual([{ method: "POST", path: "workflows", body: { type: "design" }, etag: null }]);
            expect(screen.getByLabelText("Workflow log")).toHaveTextContent("first second");
            await waitFor(() => expect(screen.getByRole("button", { name: "Design Outputs" })).toBeEnabled());
        });

    it("asks for the options, steps and variants first", async () => {
        const saved = { ...PANEL.settings, options: { columns: 4 } };
        serve([{ ...PANEL, settings: saved }], { j1: { status: "completed" } });
        show();
        fireEvent.click(await screen.findByRole("button", { name: "Panel" }));

        expect(screen.getByLabelText("Columns")).toHaveValue(4);
        fireEvent.click(screen.getByLabelText("Frame"));
        fireEvent.click(screen.getByLabelText("Render"));
        fireEvent.click(await screen.findByLabelText("Lite"));
        fireEvent.click(screen.getByLabelText("Default"));
        expect(sent).toEqual([]);
        fireEvent.click(screen.getByRole("button", { name: "Run" }));

        await waitFor(() => expect(sent).toHaveLength(1));
        expect(sent[0].body).toEqual({ type: "panel", options: { columns: 4, frame: true }, variants: ["Lite"], turned_off: ["render"] });
    });

    it("opens the step that failed and offers the files", async () => {
        serve([workflow("design")], {
            j1: {
                status: "completed", message: "Nothing was committed. 2 files are ready.",
                result_metadata: { file_count: 2, commit_job_id: null },
                pipeline: pipeline(
                    { id: "a", name: "Panelize", status: "success", elapsed_ms: 1500, log: "made it" },
                    { id: "b", name: "Render", status: "failure", message: "exit code 1", log: "it broke" },
                ),
            },
            c1: { status: "completed", message: "Committed 2 files" },
        });
        show();
        fireEvent.click(await screen.findByRole("button", { name: "Design Outputs" }));

        expect(await screen.findByText("Some steps failed")).toBeInTheDocument();
        expect(screen.getByText(/it broke/)).toBeInTheDocument();
        expect(screen.queryByText("made it")).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: /Panelize/ }));
        expect(screen.getByText("made it")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Download" })).toBeEnabled();

        fireEvent.click(screen.getByRole("button", { name: "Commit" }));
        expect(await screen.findByText("Committed 2 files")).toBeInTheDocument();
        expect(sent[1].path).toBe("workflow-runs/j1/commit");
        expect(screen.queryByRole("button", { name: "Commit" })).toBeNull();
    });

    it("follows the commit a run asked for, and says why it failed", async () => {
        serve([workflow("design")], {
            j1: { status: "completed", result_metadata: { file_count: 1, commit_job_id: "c9" }, pipeline: pipeline({ id: "a", name: "A", status: "success" }) },
            c9: { status: "failed", error_message: "The folder is a link" },
        });
        show();
        fireEvent.click(await screen.findByRole("button", { name: "Design Outputs" }));
        expect(await screen.findByText("The folder is a link")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Commit" })).toBeEnabled();
    });

    it("says why a run stopped before its first step, without a log", async () => {
        serve([workflow("design")], { j1: { kind: "workflow_run", status: "failed", error_message: "The output runner isn't running." } });
        show();
        fireEvent.click(await screen.findByRole("button", { name: "Design Outputs" }));
        expect(await screen.findByText("The output runner isn't running.")).toBeInTheDocument();
        expect(screen.queryByLabelText("Workflow log")).toBeNull();
    });

    it("picks up the run that is going, and can cancel it", async () => {
        serve([workflow("design")], { j7: { status: "running", pipeline: pipeline({ id: "a", name: "Panelize", status: "in_progress" }) } },
            [{ job_id: "j7", workflow: "design", status: "running", created_at: "" }]);
        show();
        expect(await screen.findByLabelText("in progress")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Design Outputs" })).toBeDisabled();
        fireEvent.click(screen.getByRole("button", { name: "Cancel run" }));
        await waitFor(() => expect(sent.map((request) => request.path)).toEqual(["j7/cancel"]));
    });
});

describe("the menu of a workflow", () => {
    it("lists what the role can do with it", async () => {
        const mine = workflow("mine", { origin: "project" }, { name: "Mine" });
        const shared = workflow("ours", { origin: "shared", shared: true, can_edit: false }, { name: "Ours" });
        serve([workflow("design", { customized: true }), mine, shared]);
        const { unmount } = show();
        const expected = {
            "Design Outputs": ["Edit", "Duplicate", "Copy to a project", "Export", "Hide", "Reset to default"],
            Mine: ["Edit", "Duplicate", "Copy to a project", "Export", "Remove"],
            Ours: ["Edit", "Duplicate", "Copy to a project", "Export", "Hide"],
        };
        for (const [name, labels] of Object.entries(expected)) {
            await openMenu(name);
            expect(items()).toEqual(labels);
            closeMenu();
        }
        unmount();
        show(true, "admin");
        await openMenu("Mine");
        expect(items()).toContain("Share with all projects");
        closeMenu();
        await openMenu("Ours");
        expect(items()).toContain("Stop sharing");
    });

    it("shows the last run again", async () => {
        serve([workflow("design")], { j3: { status: "completed" } }, [{ job_id: "j3", workflow: "design", status: "completed", created_at: "" }]);
        show(false, "viewer");
        expect(await screen.findByRole("button", { name: "Design Outputs" })).toBeDisabled();
        await openMenu("Design Outputs");
        await choose("Last run");
        expect(await screen.findByText("Completed")).toBeInTheDocument();
    });

    it("duplicates under a free name", async () => {
        serve([workflow("design"), workflow("copy", { origin: "project" }, { name: "Design outputs copy" })]);
        show();
        await openMenu("Design Outputs");
        await choose("Duplicate");
        await waitFor(() => expect(sent).toHaveLength(1));
        expect(sent[0].body).toEqual({ ...DEFINITION, name: "Design Outputs copy 2" });
    });

    it("saves only the options that differ from the workflow's", async () => {
        serve([{ ...PANEL, origin: "shared", shared: true, can_edit: false }]);
        show();
        await openMenu("Panel");
        await choose("Edit");
        const choices = within(await screen.findByRole("group", { name: "In this project" }));
        fireEvent.change(choices.getByLabelText("Columns"), { target: { value: "5" } });
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
        await waitFor(() => expect(sent).toEqual([{
            method: "PUT", path: "workflow-definitions/panel/settings", etag: '"panel-s"',
            body: { ...PANEL.settings, options: { columns: 5 } },
        }]));
    });

    it("hides one and brings it back", async () => {
        const hidden = workflow("design", { settings: { ...PANEL.settings, hidden: true } });
        serve([hidden, PANEL]);
        show();
        await screen.findByRole("button", { name: "Panel" });
        expect(screen.queryByRole("button", { name: "Design Outputs" })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Show hidden (1)" }));
        await openMenu("Design Outputs");
        await choose("Show");
        await waitFor(() => expect(sent).toHaveLength(1));
        expect(sent[0].body).toMatchObject({ hidden: false });
    });

    it("asks before it removes one", async () => {
        serve([PANEL]);
        show();
        await openMenu("Panel");
        await choose("Remove");
        expect(await screen.findByText("Remove Panel?")).toBeInTheDocument();
        expect(sent).toEqual([]);
        fireEvent.click(screen.getByRole("button", { name: "Remove" }));
        await waitFor(() => expect(sent[0]).toMatchObject({ method: "DELETE", path: "workflow-definitions/panel", etag: '"panel-1"' }));
    });
});

describe("the editor", () => {
    it("opens an empty new workflow under a free name, and gives the cards back", async () => {
        serve([workflow("one", { origin: "project" }, { name: "New workflow" })]);
        show();
        const cards = () => screen.findAllByRole("button", { name: "New workflow" });
        fireEvent.click((await cards())[0]);
        expect(await screen.findByRole("heading", { name: "New workflow copy" })).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Back to workflows" }));
        expect(await cards()).toHaveLength(2);
        expect(sent).toEqual([]);
    });

    it("opens a workflow from its card", async () => {
        serve([PANEL]);
        show();
        await openMenu("Panel");
        await choose("Edit");
        expect(await screen.findByRole("group", { name: "Details" })).toBeInTheDocument();
    });
});

describe("copying a workflow to a project", () => {
    it("sends it as this project uses it, under a name that is free there", async () => {
        serve([{ ...PANEL, settings: { ...PANEL.settings, save_to: "renders" } }]);
        const here = vi.mocked(fetchApi).getMockImplementation()!;
        vi.mocked(fetchApi).mockImplementation(async (input, init) => {
            const url = String(input);
            if (url === "/api/projects/") return Response.json([{ id: "p1", name: "Here" }, { id: "p2", name: "b", display_name: "Beta" }]);
            return here(url.replace("/projects/p2/", "/projects/p1/there/"), init);
        });
        vi.mocked(fetchApi).mockImplementationOnce(here);
        show();
        await openMenu("Panel");
        await choose("Copy to a project");
        expect(screen.getByRole("button", { name: "Copy" })).toBeDisabled();
        await waitFor(() => expect(screen.getByRole("combobox", { name: "To project" })).toHaveTextContent("Choose a project"));
        await chooseOption("To project", "Beta");
        const list = listOf([PANEL]);
        const now = vi.mocked(fetchApi).getMockImplementation()!;
        vi.mocked(fetchApi).mockImplementation(async (input, init) =>
            (String(input) === "/api/projects/p2/workflow-definitions" && !init?.method ? Response.json(list) : now(input, init)));
        fireEvent.click(screen.getByRole("button", { name: "Copy" }));
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Panel copied to Beta"));
        expect(sent).toEqual([{
            method: "POST", path: "there/workflow-definitions", body: { ...PANEL.definition, name: "Panel copy", save_to: "renders" }, etag: null,
        }]);
        expect(screen.queryByRole("dialog")).toBeNull();
    });
});

describe("importing a workflow", () => {
    const chooseFile = async (answer: () => Response) => {
        serve([PANEL]);
        const here = vi.mocked(fetchApi).getMockImplementation()!;
        vi.mocked(fetchApi).mockImplementation(async (input, init) => {
            const answered = await here(input, init);
            return String(input).endsWith("/import") ? answer() : answered;
        });
        show();
        await screen.findByRole("button", { name: "Panel" });
        const file = new File(["x"], "Panel.zip");
        fireEvent.change(screen.getByLabelText("Workflow file"), { target: { files: [file] } });
        return file;
    };
    const refusal = (status: number, body: object) => () => Response.json(body, { status });

    it("sends the file, and says which workflow it was", async () => {
        const file = await chooseFile(() => Response.json(workflow("new", {}, { name: "Panel copy" })));
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Panel copy imported"));
        expect(sent).toEqual([{ method: "POST", path: "workflow-definitions/import", body: file, etag: null }]);
    });

    it("lists the files that didn't come with it, and imports it anyway", async () => {
        await chooseFile(refusal(409, { detail: "x", code: "files_missing", missing: ["a.json", "b.py"] }));
        expect(await screen.findByText(/Panel.zip doesn't have a.json, b.py/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Import anyway" }));
        await waitFor(() => expect(sent.at(-1)?.path).toBe("workflow-definitions/import?without_files=true"));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("says why a file can't be imported", async () => {
        await chooseFile(refusal(422, { detail: "Panel.zip isn't a workflow exported from Prism" }));
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Panel.zip isn't a workflow exported from Prism"));
    });
});
