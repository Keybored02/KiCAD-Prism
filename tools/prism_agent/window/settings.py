"""Settings: the server and account, and what Prism does on this computer."""

from __future__ import annotations

import time
import tkinter as tk
from tkinter import filedialog

from kicad_plugin import agent_launcher
from kicad_plugin import prism_theme as th
from kicad_plugin.agent_client import AgentClient, AgentUnavailable

from . import setup, ui


class Settings(ui.Sheet):
    def __init__(self, parent):
        super().__init__(parent, "Prism settings")
        self.saved: dict = {}
        self.library: dict = {}
        self.server = tk.StringVar(self)
        self.token = tk.StringVar(self)
        self.login = tk.BooleanVar(self)
        self.links = tk.BooleanVar(self)
        self.folders: list[str] | None = None

        gutter = ui.px(th.SP_LG)
        foot = tk.Frame(self, bg=ui.pal["background"])
        foot.pack(side="bottom", fill="x", padx=gutter, pady=gutter)
        ui.button(foot, "Save", self._save, "primary").pack(side="left")
        ui.button(foot, "Stop agent", self._stop, "danger").pack(side="right")
        ui.button(foot, "Restart agent", self._restart).pack(side="right", padx=ui.px(6))
        self.scroll = ui.Scroll(self)
        self.scroll.pack(fill="both", expand=True, padx=(gutter, ui.px(10)), pady=(gutter, 0))
        self.scroll.canvas.configure(width=ui.px(560), height=min(ui.px(640), self.winfo_screenheight() - ui.px(200)))
        self.after(10, self._load)

    # -- loading ---------------------------------------------------------------

    def _call(self, work) -> dict | None:
        try:
            return ui.wait(self, work) or {}
        except AgentUnavailable as exc:
            ui.tell(self, str(exc))
            return None

    def _load(self) -> None:
        def work():
            agent = AgentClient()
            return {"saved": agent.settings(), "library": agent.library()}

        found = self._call(work)
        if found is None:
            return
        self.library = found["library"] or {}
        self._use(found["saved"] or {})

    def _use(self, saved: dict) -> None:
        self.saved = saved
        settings = saved.get("settings") or {}
        self.server.set(settings.get("server_url") or "")
        self.token.set("")
        self.login.set(bool((saved.get("autostart") or {}).get("enabled")))
        self.links.set(bool((saved.get("protocol") or {}).get("registered")))
        # An agent from before this setting does not send it, and would drop it on save.
        self.folders = list(settings["projects_roots"] or []) if "projects_roots" in settings else None
        self._draw()

    # -- drawing ---------------------------------------------------------------

    def _draw(self) -> None:
        page = self.scroll.new_page()
        self._draw_server(page)
        self._draw_library(page)
        self._draw_folders(page)
        self._draw_computer(page)
        self.scroll.show(page)

    def _draw_server(self, page) -> None:
        who = self.saved.get("identity") or {}
        card = ui.card(page, "Server")
        line = ui.row(card)
        up = bool(who.get("reachable"))
        ui.badge(line, "Connected" if up else "Unreachable", "success" if up else "destructive").pack(
            side="right", padx=(ui.px(8), 0))
        ui.entry(line, self.server).pack(side="left", fill="x", expand=True, ipady=ui.px(5))

        user = who.get("user")
        line = ui.row(card, th.SP_MD)
        if up and not who.get("auth_enabled"):
            ui.label(line, who.get("note") or "This server has sign-in turned off.", "muted_fg").pack(side="left")
        elif user:
            ui.button(line, "Sign out", self._sign_out).pack(side="right")
            ui.label(line, "Signed in as", "muted_fg").pack(side="left")
            ui.label(line, user.get("email") or "?").pack(side="left", padx=ui.px(6))
            if user.get("role"):
                ui.badge(line, str(user["role"]), "primary").pack(side="left")
        else:
            ui.button(line, "Sign in", self._sign_in, "primary").pack(side="left")

        has = bool((self.saved.get("settings") or {}).get("has_token"))
        ui.label(card, "API token", style="bold").pack(fill="x", pady=(ui.px(th.SP_MD), 0))
        ui.label(card, "To connect without a browser. " + ("One is saved: paste another to replace it." if has else
                 "Prism keeps it on this computer and does not show it again."), "muted_fg", wrap=True).pack(fill="x")
        line = ui.row(card, 6)
        if has:
            ui.button(line, "Clear", self._clear_token).pack(side="right", padx=(ui.px(8), 0))
        ui.entry(line, self.token, secret=True).pack(side="left", fill="x", expand=True, ipady=ui.px(5))

    def _draw_library(self, page) -> None:
        card = ui.card(page, "Symbol library")
        state = self.library
        if not state.get("configured"):
            ui.label(card, "Prism found no KiCad settings on this computer.", "muted_fg").pack(fill="x")
            return
        linked, stale = state.get("linked"), state.get("stale")
        line = ui.row(card)
        ui.button(line, "Link again" if linked or stale else "Link Prism", self._link,
                  "ghost" if linked else "primary").pack(side="right")
        ui.label(line, f"KiCad {state.get('kicad_version') or ''}").pack(side="left", padx=(0, ui.px(8)))
        text, tone = ("Linked", "success") if linked else ("Another server", "warning") if stale else ("Not linked", "muted")
        ui.badge(line, text, tone, hint=state.get("linked_url") or "").pack(side="left")
        ui.label(card, "Puts the parts of your Prism library in KiCad's Remote Symbols panel.", "muted_fg", wrap=True).pack(
            fill="x", pady=(ui.px(6), 0))

    def _draw_folders(self, page) -> None:
        card = ui.card(page, "Project folders")
        if self.folders is None:
            ui.label(card, "The running agent is too old for this setting. Restart it.", "warning").pack(fill="x")
            return
        ui.label(card, "Where Prism looks for the projects that links open.", "muted_fg").pack(fill="x")
        for folder in self.folders:
            line = ui.row(card, 6)
            ui.button(line, "Remove", lambda folder=folder: self._remove(folder), "ghost").pack(side="right")
            ui.label(line, folder).pack(side="left")
        ui.button(ui.row(card, th.SP_SM), "Add a folder", self._add).pack(side="left")

    def _draw_computer(self, page) -> None:
        card = ui.card(page, "This computer")
        ui.check(card, "Start the Prism agent at login", self.login).pack(fill="x")
        if (self.saved.get("protocol") or {}).get("supported"):
            ui.check(card, "Open prism:// links with Prism", self.links).pack(fill="x", pady=(ui.px(8), 0))

    # -- actions ---------------------------------------------------------------

    def _add(self) -> None:
        folder = filedialog.askdirectory(parent=self, title="Choose a folder with your projects", mustexist=True)
        if folder and folder not in self.folders:
            self.folders.append(folder)
            self._draw()

    def _remove(self, folder: str) -> None:
        self.folders.remove(folder)
        self._draw()

    def _store(self, changes: dict) -> bool:
        """Save, and show what the agent could not do."""
        saved = self._call(lambda: AgentClient().save_settings(changes))
        if saved is None:
            return False
        if saved.get("error"):
            ui.tell(self, saved["error"])
        self._use(saved)
        return not saved.get("error")

    def _save(self) -> None:
        if not self.saved:
            return
        changes = {"server_url": self.server.get().strip(), "autostart": self.login.get()}
        if self.token.get().strip():
            changes["api_token"] = self.token.get().strip()
        if (self.saved.get("protocol") or {}).get("supported"):
            changes["protocol_handler"] = self.links.get()
        if self.folders is not None:
            changes["projects_roots"] = self.folders
        if self._store(changes):
            self.close()

    def _clear_token(self) -> None:
        self._store({"clear_token": True})

    def _sign_in(self) -> None:
        # Sign in to the address on screen, which may not be saved yet.
        address = self.server.get().strip()
        if not address:
            ui.tell(self, "Enter the address of your Prism server first.")
        elif self._store({"server_url": address}):
            saved = setup.sign_in(self)
            if saved and not saved.get("cancelled"):
                self._use(saved)

    def _sign_out(self) -> None:
        if not ui.ask(self, "Sign out of Prism on this computer?", "Sign out", "Sign out"):
            return
        saved = self._call(lambda: AgentClient().sign_out())
        if saved is None:
            return
        if saved.get("warning"):
            ui.tell(self, saved["warning"])
        self._use(saved)

    def _link(self) -> None:
        done = self._call(lambda: AgentClient().link_library())
        if done is None:
            return
        ui.tell(self, done.get("error") or f"Linked to KiCad {done.get('kicad_version') or ''}. Restart KiCad to see it.")
        self._load()

    def _restart(self) -> None:
        try:
            if not ui.wait(self, agent_launcher.restart_agent):
                ui.tell(self, "The agent has not answered yet. It may still be starting.")
                return
        except agent_launcher.LaunchError as exc:
            ui.tell(self, str(exc))
            return
        self._load()

    def _stop(self) -> None:
        if not ui.ask(self, "Stop the Prism agent? This window needs it.", "Stop agent", "Stop"):
            return

        def work():
            AgentClient().quit()
            time.sleep(0.5)  # it answers first, then it stops

        try:
            ui.wait(self, work)
        except AgentUnavailable:
            pass  # already stopped
        self.close()
