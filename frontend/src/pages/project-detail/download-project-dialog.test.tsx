// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { DownloadProjectDialog } from "./download-project-dialog";
import { ProjectActionsMenu } from "./project-actions-menu";

const fetchMock = vi.fn();
const saved: string[] = [];

beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("PointerEvent", MouseEvent);
    URL.createObjectURL = vi.fn(() => "blob:zip");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        saved.push(this.download);
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockReset();
    saved.length = 0;
});

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

function openDialog(onOpenChange = vi.fn()) {
    const view = render(<DownloadProjectDialog projectId="p 1" commit={COMMIT} open onOpenChange={onOpenChange} />);
    return { ...view, onOpenChange };
}

it("downloads the shown commit with its libraries, under the server's name", async () => {
    fetchMock.mockResolvedValue(new Response("zip", { headers: { "Content-Disposition": 'attachment; filename="Demo-0123456.zip"' } }));
    const { onOpenChange } = openDialog();
    expect(screen.getByText("0123456")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/projects/p%201/package.zip?contents=libraries&commit=${COMMIT}`);
    expect(saved).toEqual(["Demo-0123456.zip"]);
});

it("asks for the contents that are chosen", async () => {
    fetchMock.mockResolvedValue(new Response("zip"));
    openDialog();
    fireEvent.click(screen.getByRole("radio", { name: "With 3D models" }));
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(saved).toEqual(["project.zip"]));
    expect(fetchMock.mock.calls[0][0]).toContain("contents=models");
});

it("says why it failed and can be tried again", async () => {
    const error = vi.spyOn(toast, "error").mockReturnValue("");
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ detail: "a.kicad_sch is not on this server." }), { status: 409 }));
    const { onOpenChange } = openDialog();
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(error).toHaveBeenCalledWith("a.kicad_sch is not on this server."));
    expect((screen.getByRole("button", { name: "Download" }) as HTMLButtonElement).disabled).toBe(false);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(saved).toEqual([]);
});

it("stops the download when it is closed", () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    const { unmount } = openDialog();
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect((screen.getByRole("button", { name: "Preparing…" }) as HTMLButtonElement).disabled).toBe(true);
    unmount();
    expect((fetchMock.mock.calls[0][1] as RequestInit).signal?.aborted).toBe(true);
});

it("is in the project menu only for roles that may download", async () => {
    const menu = (canDownload: boolean) => (
        <ProjectActionsMenu projectId="p" commit={COMMIT} revision={null} canDownload={canDownload} canManage={false} checks={{ projectId: "p", commit: COMMIT, enabled: true, isAdmin: false, onEnabledChange: () => undefined }} />
    );
    const view = render(menu(false));
    const trigger = screen.getByRole("button", { name: "Project actions" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "Open in KiCad" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Download Project" })).toBeNull();
    view.rerender(menu(true));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Download Project" }));
    expect(await screen.findByRole("dialog", { name: "Download Project" })).toBeTruthy();
});
