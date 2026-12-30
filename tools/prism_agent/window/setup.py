"""The first run: sign in, and the two things Prism can set up on this computer."""

from __future__ import annotations

import tkinter as tk

from kicad_plugin import prism_theme as th
from kicad_plugin.agent_client import AgentClient, AgentUnavailable

from . import ui

# In the agent's settings, so a new version of the plugin does not ask again.
MARKER = "first_run_done"


def sign_in(parent) -> dict | None:
    """Sign in through the browser. The new settings, or None if it did not happen."""
    waiting = ui.Sheet(parent, "Sign in to Prism")
    body = tk.Frame(waiting, bg=ui.pal["background"])
    body.pack(padx=ui.px(th.SP_LG), pady=ui.px(th.SP_LG))
    ui.label(body, "Approve the sign-in in your browser. This closes by itself.").pack(fill="x")
    stopped = []
    stop = ui.label(ui.row(body, th.SP_LG), "Cancel", "muted_fg")
    stop.configure(cursor="hand2", takefocus=1)
    stop.pack(side="left")

    # Not ui.button, nor Sheet.close: both ignore clicks while something runs, and this must not.
    def cancel(_event=None):
        stopped.append(True)

    stop.bind("<Button-1>", cancel)
    waiting.bind("<Escape>", cancel)
    waiting.protocol("WM_DELETE_WINDOW", cancel)
    waiting.open(stop)
    problem = ""
    done = None
    try:
        done = ui.wait(waiting, lambda: AgentClient().sign_in(), cancelled=lambda: bool(stopped))
        if stopped:
            ui.wait(waiting, lambda: AgentClient().cancel_sign_in())
    except AgentUnavailable as exc:
        problem = "" if stopped else str(exc)
    waiting.destroy()
    if done and done.get("error") and not done.get("cancelled"):
        problem = done["error"]
    if problem:
        ui.tell(parent, problem)
    return None if problem else done


class Setup(ui.Sheet):
    def __init__(self, parent, saved: dict):
        super().__init__(parent, "Set up Prism")
        self.saved = saved
        self.resizable(False, False)
        self.login = tk.BooleanVar(self, True)
        self.links = tk.BooleanVar(self, True)
        self.server = tk.StringVar(self, (saved.get("settings") or {}).get("server_url") or "")
        self.body = tk.Frame(self, bg=ui.pal["background"])
        self.body.pack(padx=ui.px(th.SP_LG), pady=ui.px(th.SP_LG))
        self._draw()

    def _draw(self) -> None:
        for child in self.body.winfo_children():
            child.destroy()
        ui.label(self.body, "Set up Prism", style="title").pack(fill="x", pady=(0, ui.px(th.SP_MD)))

        server = ui.card(self.body, "Server")
        ui.label(server, "The address you open Prism at in your browser.", "muted_fg").pack(fill="x")
        line = ui.row(server, th.SP_SM)
        who = self.saved.get("identity") or {}
        if who.get("signed_in"):
            ui.badge(line, "Signed in", "success").pack(side="right", padx=(ui.px(8), 0))
        else:
            ui.button(line, "Connect", self._connect).pack(side="right", padx=(ui.px(8), 0))
        field = ui.entry(line, self.server)
        field.configure(width=48)
        field.pack(side="left", fill="x", expand=True, ipady=ui.px(5))

        options = ui.card(self.body, "This computer")
        ui.check(options, "Start the Prism agent at login", self.login).pack(fill="x")
        if (self.saved.get("protocol") or {}).get("supported"):
            ui.check(options, "Open prism:// links with Prism", self.links).pack(fill="x", pady=(ui.px(8), 0))
        ui.label(options, "Both are for your account only. You can change this later in Settings.", "muted_fg", wrap=True).pack(
            fill="x", pady=(ui.px(8), 0))

        line = ui.row(self.body)
        ui.button(line, "Finish", self._finish, "primary").pack(side="left")
        ui.button(line, "Skip", self._skip, "ghost").pack(side="right")

    def _save(self, changes: dict) -> dict | None:
        try:
            done = ui.wait(self, lambda: AgentClient().save_settings(changes))
        except AgentUnavailable as exc:
            ui.tell(self, str(exc))
            return None
        if done.get("error"):
            ui.tell(self, done["error"])
        return done

    def _connect(self) -> None:
        """Save the address, then sign in when that server asks for it."""
        saved = self._save({"server_url": self.server.get().strip()})
        if saved is None:
            return
        self.saved = saved
        who = saved.get("identity") or {}
        if not who.get("reachable"):
            ui.tell(self, "Prism does not answer at that address.")
        elif who.get("sign_in_required") and not who.get("signed_in"):
            self.saved = sign_in(self) or saved
        else:
            ui.tell(self, "Connected.")
        self._draw()

    def _finish(self) -> None:
        changes = {MARKER: True, "autostart": self.login.get()}
        if (self.saved.get("protocol") or {}).get("supported"):
            changes["protocol_handler"] = self.links.get()
        if self.server.get().strip():
            changes["server_url"] = self.server.get().strip()
        if self._save(changes) is not None:
            self.close()

    def _skip(self) -> None:
        self._save({MARKER: True})
        self.close()
