import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ApiHttpError } from "@/lib/api";
import { forgetServerState } from "@/lib/server-state";

import type { AvailablePlugin, Plugin, PluginRepository } from "./types";

const mocks = vi.hoisted(() => ({
    listPlugins: vi.fn(), readPlugin: vi.fn(), listReleases: vi.fn(), addPlugin: vi.fn(), uploadPlugin: vi.fn(), installVersion: vi.fn(),
    applyVersion: vi.fn(), updatePlugin: vi.fn(), removePlugin: vi.fn(), listRepositories: vi.fn(), searchPlugins: vi.fn(),
    addRepository: vi.fn(), refreshRepository: vi.fn(), removeRepository: vi.fn(), checkPlugins: vi.fn(),
}));
const jobs = vi.hoisted(() => ({ useJob: vi.fn(() => ({ job: null, logs: ["first", "no such package"], error: null })) }));

vi.mock("./api", () => ({ ...mocks, PLUGINS_KEY: ["settings", "plugins"], REPOSITORIES_KEY: ["settings", "plugin-repositories"] }));
vi.mock("@/features/workflows/use-job", () => jobs);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from "sonner";

import { SettingsButton } from "@/components/workspace/settings-button";

import { PluginsSettings } from "./plugins-settings";
import { noticeOf } from "./status";

const URL = "https://repository.kicad.org/repository.json";
const kicad: PluginRepository = { id: 1, name: "KiCad official repository", url: URL, plugins: 131, checked_at: "2026-12-30T12:00:00Z", error: "" };
const kikit: Plugin = {
    id: "kikit", name: "KiKit", source: { kind: "pypi", package: "KiKit" }, version: "1.8.1", enabled: true, pinned: false,
    commands: ["kikit"], starts: {}, about: { summary: "Panels", license: "MIT", homepage: "https://example.org", starts: [], size: 1 },
    ready: true, problem: "", tested: null, update: "", check_error: "", job: null, etag: '"plugin:kikit:3"',
};
const bom: Plugin = {
    ...kikit, id: "bom", name: "BOM", version: "2.9", commands: [], source: { kind: "repository", repository: URL, identifier: "org.bom" },
    about: { ...kikit.about, summary: "Parts", starts: ["bom/run.py", "bom/window.py"] }, update: "2.10", etag: '"plugin:bom:1"',
};
const listed: AvailablePlugin = {
    identifier: "org.bom", name: "BOM", description: "Parts", author: "Ada", repository: 1, repository_url: URL, plugin: "bom", version: "2.10", problem: "", tested: null,
};
const old: AvailablePlugin = { ...listed, identifier: "org.old", name: "Old", plugin: "org-old", version: "1.0", problem: "For KiCad 9.0" };

const click = (name: string | RegExp, role = "button") => fireEvent.click(screen.getByRole(role, { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function choose(plugin: string, item: string) {
    fireEvent.keyDown(await screen.findByRole("button", { name: `Actions for ${plugin}` }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}

beforeEach(() => {
    mocks.listPlugins.mockResolvedValue([bom, kikit]);
    mocks.listRepositories.mockResolvedValue([kicad]);
    mocks.searchPlugins.mockResolvedValue([listed, old]);
    for (const change of [mocks.addPlugin, mocks.uploadPlugin, mocks.installVersion, mocks.applyVersion, mocks.updatePlugin, mocks.addRepository]) {
        change.mockResolvedValue(kikit);
    }
});
afterEach(() => {
    cleanup();
    forgetServerState(["settings"]);
    vi.clearAllMocks();
});

it("lists the installed plugins with their commands, and updates one", async () => {
    render(<PluginsSettings />);
    expect(await screen.findByText("KiKit")).toBeTruthy();
    expect(screen.getByText("kikit")).toBeTruthy();
    expect(screen.getByText("PyPI, KiKit")).toBeTruthy();
    expect(await screen.findByText("KiCad official repository")).toBeTruthy();
    expect(screen.getByText(/names no command/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Update BOM" }));
    await waitFor(() => expect(mocks.installVersion).toHaveBeenCalledWith(bom, "2.10"));
    type("Search plugins", "panel");
    expect(screen.queryByText("BOM")).toBeNull();
    type("Search plugins", "nothing");
    expect(screen.getByText("No plugins match")).toBeTruthy();
});

it("looks for updates now, and says when it can't or when a plugin is for another KiCad", async () => {
    mocks.listPlugins.mockResolvedValue([{ ...kikit, check_error: "pypi.org doesn't answer" }, { ...bom, update: "", problem: "It is for KiCad 9.0, and this server has 11.0" }]);
    mocks.checkPlugins.mockResolvedValueOnce([kikit, bom]).mockResolvedValueOnce([kikit]);
    render(<PluginsSettings />);
    expect(await screen.findByText("Could not look for updates: pypi.org doesn't answer")).toBeTruthy();
    expect(screen.getByText("It is for KiCad 9.0, and this server has 11.0.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Update/ })).toBeNull();
    for (const found of ["1 update found", "No updates"]) {
        await waitFor(() => expect((screen.getByRole("button", { name: "Check for updates" }) as HTMLButtonElement).disabled).toBe(false));
        click("Check for updates");
        await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith(found));
    }
});

it("tells administrators on the Settings button, and nobody else", async () => {
    render(<SettingsButton isAdmin onClick={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "Open settings: 1 plugin update" })).toBeTruthy();
    cleanup();
    mocks.listPlugins.mockClear();
    render(<SettingsButton isAdmin={false} onClick={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Open settings" })).toBeTruthy();
    expect(mocks.listPlugins).not.toHaveBeenCalled();
    const problem = "It is for KiCad 9.0";
    expect(noticeOf([{ ...bom, enabled: false }, kikit])).toBe("");
    expect(noticeOf([bom, bom, { ...kikit, problem }])).toBe("2 plugin updates, 1 plugin for another KiCad");
});

it("installs KiKit from PyPI, where its command is", async () => {
    const tested = { version: "1.8.1", kicad: "10.0.4", pypi: "KiKit", note: "3D printed stencils need OpenSCAD on the server." };
    const window: AvailablePlugin = { ...listed, identifier: "com.github.yaqwsx.kikit", name: "KiKit", plugin: "kikit", tested };
    const installed: Plugin = {
        ...bom, id: "com-github-yaqwsx-kikit", name: "KiKit", tested, source: { kind: "repository", repository: URL, identifier: window.identifier }, about: { ...bom.about, starts: [] },
    };
    mocks.listPlugins.mockResolvedValue([installed]);
    mocks.searchPlugins.mockResolvedValue([window]);
    render(<PluginsSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Switch to it" }));
    await waitFor(() => expect(mocks.addPlugin).toHaveBeenLastCalledWith({ kind: "pypi", package: "KiKit" }));
    await waitFor(() => expect(mocks.removePlugin).toHaveBeenCalledWith(installed));
    click("Available");
    expect(await screen.findByText("from PyPI")).toBeTruthy();
    expect(screen.getByText("Tested on KiCad 10.0.4")).toBeTruthy();
    expect(screen.getByText(tested.note)).toBeTruthy();
    await waitFor(() => expect((screen.getByRole("button", { name: "Install KiKit" }) as HTMLButtonElement).disabled).toBe(false));
    click("Install KiKit");
    await waitFor(() => expect(mocks.addPlugin).toHaveBeenCalledTimes(2));
    // The server knows that the command is on PyPI.
    expect(mocks.addPlugin).toHaveBeenLastCalledWith({ kind: "repository", repository: URL, identifier: window.identifier }, "2.10");
});

it("installs other packages with a plugin", async () => {
    mocks.listPlugins.mockResolvedValue([{ ...kikit, source: { ...kikit.source, extras: ["setuptools<81"] } }]);
    render(<PluginsSettings />);
    expect(await screen.findByText("PyPI, KiKit, with setuptools<81")).toBeTruthy();
    await choose("KiKit", "Extra packages");
    type("Packages", "setuptools<81, PcbDraw,");
    click("Install again");
    await waitFor(() => expect(mocks.installVersion).toHaveBeenCalledWith(expect.objectContaining({ id: "kikit" }), "1.8.1", ["setuptools<81", "PcbDraw"]));
});

it("installs an available plugin at the version it shows", async () => {
    render(<PluginsSettings />);
    await screen.findByText("KiKit");
    click("Available");
    expect(await screen.findByText("For KiCad 9.0")).toBeTruthy();
    expect(screen.getByText("Installed", { selector: "span" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Repository" })).toBeNull();
    type("Search plugins", " old ");
    await waitFor(() => expect(mocks.searchPlugins).toHaveBeenCalledWith("old", "", expect.anything()));
    click("Install Old");
    await waitFor(() => expect(mocks.addPlugin).toHaveBeenCalledWith({ kind: "repository", repository: URL, identifier: "org.old" }, "1.0"));
    expect(await screen.findByText("kikit")).toBeTruthy();
});

it("shows how far an installation is, and why one failed", async () => {
    const job = { job_id: "j", status: "running" as const, message: "Downloading", error: null, percent: 15 };
    mocks.listPlugins.mockResolvedValue([
        { ...kikit, version: "", ready: false, job },
        { ...bom, version: "", ready: false, job: { ...job, status: "failed", error: "there is no package bom" } },
    ]);
    render(<PluginsSettings />);
    expect((await screen.findByRole("progressbar", { name: "Installing KiKit" })).getAttribute("aria-valuenow")).toBe("15");
    expect(screen.getByText("Not installed")).toBeTruthy();
    expect(screen.getByText("there is no package bom")).toBeTruthy();
    click("Show log");
    expect(screen.getByLabelText("Installation log").textContent).toContain("no such package");
});

it("goes to another version, from the server or from the source", async () => {
    const installed = { installed_at: "2026-12-30T12:00:00Z", installed_by: "ada", ready: true };
    mocks.listReleases.mockResolvedValue([
        { version: "1.9", published: "2026-12-01", prerelease: true, problem: "" }, { version: "1.8.1", published: "", prerelease: false, problem: "" },
        { version: "1.8", published: "", prerelease: false, problem: "" },
    ]);
    mocks.readPlugin.mockResolvedValue({
        plugin: kikit,
        versions: [{ ...installed, version: "1.8.1", digest: "a" }, { ...installed, version: "1.8", digest: "b" }, { ...installed, version: "0.1", digest: "c", ready: false }],
        changes: [{ change: "Installed", version: "1.8.1", changed_at: "2026-12-30T12:00:00Z", changed_by: "ada" }],
    });
    render(<PluginsSettings />);
    await choose("KiKit", "Versions");
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("In use")).toBeTruthy();
    expect(dialog.getByText("Test version")).toBeTruthy();
    expect(dialog.getByText("Installed", { selector: "li span" })).toBeTruthy();
    expect(dialog.getByRole("button", { name: "Install 0.1" })).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Use 1.8" }));
    await waitFor(() => expect(mocks.applyVersion).toHaveBeenCalledWith(kikit, expect.objectContaining({ digest: "b" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await choose("KiKit", "Versions");
    fireEvent.click(await screen.findByRole("button", { name: "Install 1.9" }));
    await waitFor(() => expect(mocks.installVersion).toHaveBeenCalledWith(kikit, "1.9"));
});

it("names a command for a plugin that declares none", async () => {
    render(<PluginsSettings />);
    await choose("BOM", "Commands");
    type("bom/run.py", "bom");
    click("Save");
    await waitFor(() => expect(mocks.updatePlugin).toHaveBeenCalledWith(bom, { starts: { bom: "bom/run.py" } }));
});

it("pins, turns off and removes", async () => {
    mocks.removePlugin.mockResolvedValue(undefined);
    render(<PluginsSettings />);
    await choose("KiKit", "Pin this version");
    await waitFor(() => expect(mocks.updatePlugin).toHaveBeenCalledWith(kikit, { pinned: true }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Actions for KiKit" }) as HTMLButtonElement).disabled).toBe(false));
    await choose("KiKit", "Turn off");
    await waitFor(() => expect(mocks.updatePlugin).toHaveBeenCalledWith(kikit, { enabled: false }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Actions for KiKit" }) as HTMLButtonElement).disabled).toBe(false));
    await choose("KiKit", "Remove");
    expect(await screen.findByText(/steps that use kikit fail until KiKit is installed again/)).toBeTruthy();
    click("Remove plugin");
    await waitFor(() => expect(mocks.removePlugin).toHaveBeenCalledWith(kikit));
});

it("installs from GitHub, and asks which file when there are several", async () => {
    mocks.addPlugin.mockRejectedValueOnce(new ApiHttpError(422, "several files", "choose_file", { files: ["a.zip", "b.zip"] }));
    render(<PluginsSettings />);
    await screen.findByText("KiKit");
    click("Install from elsewhere");
    type("Repository", "o/tool");
    click("Install");
    fireEvent.keyDown(await screen.findByLabelText("The release has several files"), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "b.zip" }));
    click("Install");
    await waitFor(() => expect(mocks.addPlugin).toHaveBeenLastCalledWith({ kind: "github", repository: "o/tool", file: "b.zip", extras: [] }, ""));
    expect(await screen.findByText("kikit")).toBeTruthy();
});

it("says why a package can't be installed, and takes a file", async () => {
    mocks.addPlugin.mockRejectedValueOnce(new Error("there is no package nope"));
    render(<PluginsSettings />);
    await screen.findByText("KiKit");
    click("Install from elsewhere");
    click("PyPI");
    type("Package", "nope");
    type("Version", "2");
    type("Extra packages", "numpy<3");
    click("Install");
    expect((await screen.findByRole("alert")).textContent).toBe("there is no package nope");
    expect(mocks.addPlugin).toHaveBeenCalledWith({ kind: "pypi", package: "nope", extras: ["numpy<3"] }, "2");
    click("File");
    expect(screen.queryByRole("alert")).toBeNull();
    const file = new File(["x"], "tool.zip");
    fireEvent.change(screen.getByLabelText("File"), { target: { files: [file] } });
    click("Install");
    await waitFor(() => expect(mocks.uploadPlugin).toHaveBeenCalledWith(file));
});

it("adds, reads again and removes a repository", async () => {
    mocks.listRepositories.mockResolvedValue([{ ...kicad, error: "it is down" }]);
    mocks.refreshRepository.mockResolvedValue(kicad);
    mocks.removeRepository.mockResolvedValue(undefined);
    render(<PluginsSettings />);
    await screen.findByText("KiKit");
    click("Repositories");
    expect(await screen.findByText("it is down")).toBeTruthy();
    expect(screen.getByText(/131 plugins, read/)).toBeTruthy();
    type("Address", "https://kicad.example.org/repository.json");
    click("Add repository");
    await waitFor(() => expect(mocks.addRepository).toHaveBeenCalledWith("https://kicad.example.org/repository.json"));
    await waitFor(() => expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe(""));
    click("Read KiCad official repository again");
    await waitFor(() => expect(mocks.refreshRepository).toHaveBeenCalled());
    await waitFor(() => expect((screen.getByRole("button", { name: /^Remove KiCad/ }) as HTMLButtonElement).disabled).toBe(false));
    click("Remove KiCad official repository");
    click("Remove repository");
    await waitFor(() => expect(mocks.removeRepository).toHaveBeenCalled());
});
