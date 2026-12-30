"""The window's main page: what changed, and the repository it goes to.

Decisions live in kicad_plugin/git_workflow.py, shared with the plugin for older KiCad.
This asks the questions and shows the answers. Nothing here touches Git: the agent does.
"""

from __future__ import annotations

import contextlib
import logging
import os
import queue
import subprocess
import sys
import threading
import time
import tkinter as tk
import webbrowser

from kicad_plugin import agent_launcher, version
from kicad_plugin import git_workflow as flow
from kicad_plugin import prism_theme as th
from kicad_plugin.agent_client import PROBE_TIMEOUT, AgentClient, AgentUnavailable

from . import setup, ui, words
from .settings import Settings

log = logging.getLogger(__name__)

REOPEN = "Close the board and the schematic in KiCad WITHOUT saving, then open them again."


def fetch(path: str) -> dict:
    """Everything one page shows. Runs off the UI thread."""
    client = AgentClient()
    health = client.health() or {}
    verdict, download = version.health_verdict(health)
    out = {"health": health, "verdict": verdict, "download": download, "data": None, "changes": None,
           "stashes": [], "ignore": {}}
    if not version.usable(verdict) or not path:
        return out
    out["data"] = client.project(path) or {}
    folder = (out["data"].get("project") or {}).get("path")
    if not folder:
        return out
    # Each of these only fills one card. Without it the rest is still worth showing.
    with contextlib.suppress(AgentUnavailable):
        out["changes"] = (client.changes(path) or {}).get("changes", [])
    with contextlib.suppress(AgentUnavailable):
        out["stashes"] = (client.stashes(folder) or {}).get("stashes") or []
    with contextlib.suppress(AgentUnavailable):
        out["ignore"] = client.gitignore_status(folder) or {}
    return out


class Panel:
    def __init__(self, root: tk.Tk, path: str, problem: str = "", logo: str = ""):
        self.root, self.path, self.problem = root, path, problem
        self.git = flow.GitWorkflow()
        self.page: dict = {}  # the last fetch()
        self.message = tk.StringVar(root)  # kept while the page is built again
        self.generated_open = False
        self._generation = 0
        self._loaded_at = 0.0
        self._calls: queue.SimpleQueue = queue.SimpleQueue()
        self._build(logo)
        root.bind("<FocusIn>", self._on_focus, add="+")
        root.after(50, self._drain)

    # -- layout ----------------------------------------------------------------

    def _build(self, logo: str) -> None:
        gutter = ui.px(th.SP_LG)
        head = ui.row(self.root)
        head.pack_configure(padx=gutter, pady=(gutter, 0))
        if os.path.isfile(logo):
            self._logo = tk.PhotoImage(file=logo)  # tkinter drops an image nobody holds
            self.root.iconphoto(True, self._logo)
            small = self._logo.subsample(max(1, round(self._logo.width() / ui.px(24))))
            self._small_logo = small
            tk.Label(head, image=small, bg=ui.pal["background"]).pack(side="left", padx=(0, ui.px(8)))
        ui.button(head, "Settings", self.settings, "ghost").pack(side="right")
        ui.button(head, "Refresh", self.load, "ghost").pack(side="right")
        self.user = ui.label(head, "", "muted_fg")
        self.user.pack(side="right", padx=ui.px(6))
        self.title = ui.label(head, "Prism", style="title")
        self.title.pack(side="left")

        self.where = ui.link(self.root, "", self.open_folder, "Open this folder", "muted_fg")
        self.where.pack(fill="x", padx=gutter, pady=(ui.px(6), 0))
        self.dots = ui.row(self.root)
        self.dots.pack_configure(padx=gutter, pady=(ui.px(6), ui.px(th.SP_MD)))

        foot = tk.Frame(self.root, bg=ui.pal["background"])
        foot.pack(side="bottom", fill="x", padx=gutter, pady=gutter)
        self.foot = foot
        self.scroll = ui.Scroll(self.root)
        self.scroll.pack(fill="both", expand=True, padx=(gutter, ui.px(10)))

    # -- loading ---------------------------------------------------------------

    def show(self, path: str, problem: str = "") -> None:
        """Turn to the project of the KiCad whose button was just selected."""
        self.path, self.problem = path or self.path, problem
        self.load()

    def load(self, quiet: bool = False) -> None:
        self._generation += 1
        self._loaded_at = time.monotonic()
        generation, path = self._generation, self.path

        def work():
            try:
                answer = fetch(path)
            except AgentUnavailable:
                answer = {"health": None, "error": "The Prism agent is not running. It does all the work on this page."}
            except Exception as exc:  # noqa: BLE001 - a page that says so beats one that waits forever
                log.error("couldn't load the page", exc_info=True)
                answer = {"health": None, "error": str(exc)}
            self.post(lambda: self._loaded(generation, answer))

        threading.Thread(target=work, daemon=True).start()
        if not quiet and not self.page:
            self.where.configure(text="Contacting the agent...")

    def _loaded(self, generation: int, page: dict) -> None:
        if generation != self._generation:
            return
        if page != self.page:
            self.page = page
            self.render()
        if page["health"] is not None and version.backend_state(page["health"]) == "unknown":
            self.root.after(2000, lambda: self.load(quiet=True))  # an agent that just started is still checking

    def post(self, call) -> None:
        """Run `call` on the window's thread, the only one tkinter allows."""
        self._calls.put(call)

    def _drain(self) -> None:
        self.root.after(50, self._drain)
        while not self._calls.empty():
            self._calls.get()()

    def _on_focus(self, event) -> None:
        """Coming back from KiCad, where something was just saved."""
        idle = not ui.busy() and self.root.grab_current() is None
        if event.widget is self.root and idle and time.monotonic() - self._loaded_at > 2:
            self.load(quiet=True)

    # -- actions ---------------------------------------------------------------

    @property
    def data(self) -> dict:
        return self.page.get("data") or {}

    @property
    def repo(self) -> str:
        return (self.data.get("project") or {}).get("repo_root") or ""

    @property
    def folder(self) -> str:
        return (self.data.get("project") or {}).get("path") or ""

    def call(self, work):
        """Ask the agent. None means it refused, and the reason was shown."""
        try:
            return ui.wait(self.root, work) or {}
        except AgentUnavailable as exc:
            ui.tell(self.root, str(exc))
            return None

    def step(self, work) -> flow.Outcome:
        """One GitWorkflow step. A failure is shown here, once."""
        outcome = ui.wait(self.root, work)
        if outcome.kind in (flow.FAILED, flow.BLOCKED):
            ui.tell(self.root, outcome.error)
        return outcome

    def settings(self) -> None:
        Settings(self.root).run()
        self.load()

    def start_agent(self) -> bool:
        """Start the agent and wait until it answers."""

        def work():
            agent_launcher.start_agent()
            for _ in range(120):
                time.sleep(0.25)
                with contextlib.suppress(AgentUnavailable):
                    AgentClient().health(timeout=PROBE_TIMEOUT)
                    return True
            return False

        self.where.configure(text="Starting the Prism agent...")
        started = self._launched(work)
        self.where.configure(text="")
        return started

    def restart_agent(self) -> None:
        self._launched(agent_launcher.restart_agent)
        self.load()

    def _launched(self, work) -> bool:
        try:
            if ui.wait(self.root, work):
                return True
            ui.tell(self.root, "The agent has not answered yet. It may still be starting. Try Refresh in a moment.")
        except agent_launcher.LaunchError as exc:
            ui.tell(self.root, str(exc))
        return False

    def open_folder(self) -> None:
        if not os.path.isdir(self.folder):
            return
        if sys.platform == "win32":
            os.startfile(self.folder)  # noqa: S606 - our own path, from the agent
        else:
            subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", self.folder])

    def open_in_prism(self, commit: str = "") -> None:
        project, git = self.data.get("prism") or {}, self.data.get("git") or {}
        branch = words.commit_branch(git) if commit else ""
        self.call(lambda: AgentClient().open_in_prism(project["id"], commit=commit, branch=branch))

    def stage(self, paths=None) -> None:
        self._stage(lambda agent: agent.stage(self.repo, paths=paths, all=paths is None))

    def unstage(self, paths=None) -> None:
        self._stage(lambda agent: agent.unstage(self.repo, paths=paths, all=paths is None))

    def _stage(self, work) -> None:
        if self.call(lambda: work(AgentClient())) is not None:
            self.load(quiet=True)

    def commit(self) -> None:
        message, repo = self.message.get().strip(), self.repo
        if not message:
            ui.tell(self.root, "A commit needs a message.")
            return
        if self._commit(repo, message, bool((self.data.get("git") or {}).get("staged"))):
            self.message.set("")
        self.load()

    def _commit(self, repo: str, message: str, staged_only: bool = False) -> bool:
        done = self.step(lambda: self.git.commit(repo, message, staged_only=staged_only))
        if done.kind != flow.NEEDS_BRANCH:
            return done.ok
        branch = ui.ask_text(
            self.root, "You are on a detached commit, so this would not be on any branch.\n\n"
            "Name a branch to keep it on:", "Create a branch", "Commit",
        )
        if not branch:
            return False
        done = self.step(lambda: self.git.commit_on_new_branch(repo, branch, message, staged_only=staged_only))
        if done.ok:
            self._offer_publish(repo, branch)
        return done.ok

    def create_branch(self) -> None:
        repo = self.repo
        branch = ui.ask_text(self.root, "Name a branch to keep this commit, and any work on it:", "Create a branch", "Create")
        if branch and self.step(lambda: self.git.create_branch(repo, branch)).ok:
            self._offer_publish(repo, branch)
            self.load()

    def _offer_publish(self, repo: str, branch: str) -> None:
        """A branch was just created. Ask where it goes: nobody guesses between two remotes."""
        targets = ui.wait(self.root, lambda: self.git.new_branch_targets(repo))
        if targets.kind != flow.NEEDS_REMOTE:
            why = targets.error or "This project has no remote."
            ui.tell(self.root, f"{branch} was created on this computer only.\n\n{why}", "Branch created")
            return
        choices = ["Keep it on this computer", *(f"Publish to {r.name}  ({r.url})" for r in targets.remotes)]
        picked = ui.ask_choice(self.root, f"{branch} was created.\n\nWhere should it go?", "Publish branch", choices)
        if picked:
            self.step(lambda: self.git.publish(repo, targets.remotes[picked - 1].name))

    def push(self) -> None:
        repo = self.repo
        done = self.step(lambda: self.git.push(repo))
        if done.kind == flow.NO_REMOTE:
            ui.tell(self.root, "This project has no remote to push to.\n\nAdd one with git remote add, then push again.")
        elif done.kind == flow.NEEDS_REMOTE:
            rows = [f"{remote.name}  ({remote.url})" for remote in done.remotes]
            picked = ui.ask_choice(self.root, "This branch has not been pushed yet.\n\nPublish it to:", "Publish branch", rows, "Publish")
            if picked is None:
                return
            self.step(lambda: self.git.publish(repo, done.remotes[picked].name))
        self.load()

    def fetch(self) -> None:
        repo = self.repo
        self.step(lambda: self.git.fetch(repo))
        self.load()

    def pull(self) -> None:
        git, message = self.data.get("git") or {}, None
        if git.get("dirty"):
            yours = len(git.get("yours") or [])
            what = f"You have {words.count(yours, 'uncommitted file')}." if yours else "Some generated files are in the way."
            message = self._ask_stash(f"{what} Prism can stash them before the pull. You restore them after.")
            if message is None:
                return
        done = self.call(lambda: AgentClient().pull(self.folder, message))
        if done is not None:
            note = done.get("message") or "Done."
            if done.get("stashed"):
                note += f"\n\nYour changes are in the stash \"{done['stashed']['message']}\"."
            ui.tell(self.root, f"{note}\n\n{REOPEN}")
        self.load()

    def switch(self, ref: str = "") -> None:
        repo = self.repo
        if not ref:
            listed = self.step(lambda: self.git.switch_choices(repo))
            if listed.kind == flow.NOTHING:
                ui.tell(self.root, "There is no other branch to switch to.")
            if not listed.ok:
                return
            picked = ui.ask_choice(self.root, "Switch to which branch?", "Switch branch",
                                   [name for name, _ref in listed.choices], "Switch")
            if picked is None:
                return
            ref = listed.choices[picked][1]

        ready = self.step(lambda: self.git.switch_preflight(repo, ref))
        if ready.kind == flow.NEEDS_SETTLE and not self._settle(repo, ready.error):
            return
        if ready.kind not in (flow.DONE, flow.NEEDS_SETTLE):
            return
        if self.step(lambda: self.git.switch(repo, ref)).ok:
            ui.tell(self.root, f"Switched to {ref}.\n\n{REOPEN}")
        self.load()

    def _settle(self, repo: str, why: str) -> bool:
        """Uncommitted work is in the way of a switch. True once it is out of the way."""
        choices = ["Commit", "Stash", "Discard"]
        picked = ui.ask_choice(self.root, f"{why}\n\nWhat do you want to do with it first?", "Uncommitted changes", choices)
        if picked == 0:
            message = ui.ask_text(self.root, "Commit message:", "Commit", "Commit")
            return bool(message) and self._commit(repo, message)
        if picked == 1:
            message = self._ask_stash("Your changes will be set aside.")
            return message is not None and self.call(lambda: AgentClient().stash(repo, message)) is not None
        if picked == 2:
            sure = ui.ask(self.root, "Discard all uncommitted changes? This cannot be undone.", "Discard", "Discard", danger=True)
            return sure and self.call(lambda: AgentClient().discard(repo)) is not None
        return False

    def _ask_stash(self, why: str) -> str | None:
        return ui.ask_text(self.root, f"{why}\n\nWhat were you working on?", "Stash changes", "Stash")

    def stash(self) -> None:
        message = self._ask_stash(f"{words.count(len(self._work()), 'file')} will be set aside.")
        if message is not None and self.call(lambda: AgentClient().stash(self.folder, message)) is not None:
            ui.tell(self.root, f"Your changes are in the stash.\n\n{REOPEN}")
            self.load()

    def _work(self) -> list:
        """The user's own changes, or KiCad's files when there is nothing else."""
        changes = self.page.get("changes") or []
        return [change for change in changes if not change.get("noise")] or changes

    def discard(self) -> None:
        files = words.count(len(self._work()), "file")
        sure = ui.ask(
            self.root, f"Discard {files}? This cannot be undone.\n\nKiCad may still have them open. {REOPEN} "
            "Saving would write the discarded changes back.", "Discard changes", "Discard", danger=True,
        )
        if sure and self.call(lambda: AgentClient().discard(self.folder)) is not None:
            self.load()

    def restore(self, entry: dict, keep: bool) -> None:
        agent = AgentClient()
        work = agent.apply_stash_keep if keep else agent.apply_stash
        if self.call(lambda: work(self.folder, entry["ref"])) is not None:
            ui.tell(self.root, f"Restored \"{entry.get('message') or 'your changes'}\".\n\n{REOPEN}")
            self.load()

    def drop(self, entry: dict) -> None:
        name = entry.get("message") or "your changes"
        if not ui.ask(self.root, f"Drop the stash \"{name}\"? Its changes will be gone.", "Drop stash", "Drop", danger=True):
            return
        done = self.call(lambda: AgentClient().drop_stash(self.folder, entry["ref"]))
        if done is None:
            return
        if done.get("sha"):
            ui.tell(self.root, f"Dropped.\n\nIf that was a mistake, Git can still find it for a while:\ngit stash apply {done['sha'][:12]}")
        self.load()

    def add_ignore(self) -> None:
        done = self.call(lambda: AgentClient().add_gitignore(self.folder))
        if done is not None:
            ui.tell(self.root, "Added .gitignore. Commit it when you are ready.")
            self.load()

    # -- drawing ---------------------------------------------------------------

    def render(self) -> None:
        page = self.scroll.new_page()
        health, verdict = self.page.get("health"), self.page.get("verdict")
        data = self.page.get("data")
        project = self.data.get("project") or {}

        self.title.configure(text=project.get("name") or "Prism")
        self.where.configure(text=self.folder)
        name, who = words.people(self.data) if data else ("", "")
        self.user.configure(text=name)
        if who:
            ui.tip(self.user, who)
        self._draw_dots(words.dots(health, version.backend_state(health), data))

        if health is None:
            self._note(page, "Prism agent", self.page["error"], "Start agent", self._start_and_load)
        elif verdict == "agent_outdated":
            self._note(page, "Prism agent", f"Agent {health.get('version') or 'unknown'} is running. "
                       f"This plugin needs {version.AGENT_MIN} or newer.", "Restart the agent", self.restart_agent)
        elif verdict == "required":
            self._note(page, "Update required", "The Prism server needs a newer plugin. Update it in KiCad's "
                       "Plugin and Content Manager.", "Download", self._download)
        else:
            if verdict == "update":
                self._note(page, "Update available", "The Prism server has a newer plugin. Update it in KiCad's "
                           "Plugin and Content Manager.", "Download", self._download, "secondary")
            if project:
                self._draw_project(page)
            else:
                self._note(page, "No project", self.problem or "KiCad has no project open, or Prism does not know the file.")

        for child in self.foot.winfo_children():
            child.destroy()
        known = bool(self.data.get("prism"))
        ui.button(self.foot, "Open in Prism", self.open_in_prism, "primary", known,
                  "" if known or not project else "This project is not in Prism").pack(side="left")
        ui.label(self.foot, f"Prism {version.VERSION}", "muted_fg").pack(side="right")
        self.scroll.show(page)

    def _start_and_load(self) -> None:
        self.start_agent()
        self.load()

    def _download(self) -> None:
        webbrowser.open(self.page.get("download") or "")

    def _draw_dots(self, dots) -> None:
        for child in self.dots.winfo_children():
            child.destroy()
        for name, tone, meaning in dots:
            for text, colour in (("●", tone), (name, "muted_fg")):
                part = ui.label(self.dots, text, colour)
                part.pack(side="left", padx=(0, ui.px(4 if text == "●" else 12)))
                ui.tip(part, meaning)

    def _note(self, page, title, text, action="", command=None, kind="primary") -> tk.Frame:
        card = ui.card(page, title)
        ui.label(card, text, "muted_fg", wrap=True).pack(fill="x")
        if action:
            ui.button(ui.row(card, th.SP_MD), action, command, kind).pack(side="left")
        return card

    def _draw_project(self, page) -> None:
        git = self.data.get("git") or {}
        if git.get("detached"):
            self._draw_detached(page, git)
        if git.get("last_commit_hash"):
            self._draw_changes(page, git)
            self._draw_repository(page, git)
            self._draw_stashes(page)
            self._draw_ignore(page)
        else:
            self._note(page, "Repository", "This project is not in a Git repository.")

    def _draw_detached(self, page, git) -> None:
        origin = words.commit_branch(git)
        text = "Anything you commit here is on no branch until you create one."
        card = self._note(page, "Detached commit", f"{origin} is unchanged. {text}" if origin else text)
        line = ui.row(card, th.SP_MD)
        if origin:
            ui.button(line, f"Return to {origin}", lambda: self.switch(origin), "primary").pack(side="left", padx=(0, ui.px(8)))
        ui.button(line, "Create branch here", self.create_branch).pack(side="left")

    def _draw_changes(self, page, git) -> None:
        card = ui.card(page)
        head = ui.row(card)
        changes = self.page.get("changes")
        ui.label(head, "Uncommitted changes", style="bold").pack(side="left")
        if not changes:
            text, tone = ("Nothing to commit", "success") if changes == [] else ("Cannot read them", "warning")
            ui.badge(head, text, tone).pack(side="right")
            return

        staged = set(git.get("staged") or [])
        design = [change for change in changes if not change.get("noise")]
        noise = [change for change in changes if change.get("noise")]
        ui.badge(head, str(len(design))).pack(side="right")
        for change in design:
            self._draw_file(card, change, staged)
        if noise:
            ui.rule(card)
            arrow = "▾" if self.generated_open else "▸"
            line = ui.row(card)
            ui.badge(line, str(len(noise))).pack(side="right")
            ui.link(line, f"{arrow}  KiCad backups and generated files", self._toggle_generated).pack(side="left")
            for change in noise if self.generated_open else ():
                self._draw_file(card, change, staged)

        line = ui.row(card, th.SP_MD)
        if design:
            ui.button(line, "Stage all", self.stage).pack(side="left", padx=(0, ui.px(6)))
        if staged:
            ui.button(line, "Unstage all", self.unstage).pack(side="left", padx=(0, ui.px(6)))
        ui.button(line, "Stash", self.stash).pack(side="left")
        ui.button(line, "Discard", self.discard, "danger").pack(side="right")

        ui.rule(card)
        ui.label(card, "Commit message", "muted_fg").pack(fill="x")
        field = ui.entry(card, self.message)
        field.pack(fill="x", pady=(ui.px(6), 0), ipady=ui.px(6))
        text, possible = words.commit(sorted(staged), design)
        if possible:
            field.bind("<Return>", lambda _e: None if ui.busy() else self.commit())
        hint = "" if possible else "Stage a file first: there are no design changes to commit."
        ui.button(ui.row(card, th.SP_SM), text, self.commit, "primary", possible, hint).pack(side="left")

    def _toggle_generated(self) -> None:
        self.generated_open = not self.generated_open
        self.render()

    def _draw_file(self, card, change, staged) -> None:
        path, status = change["path"], change.get("status", "modified")
        sign = {"added": "added", "removed": "removed"}.get(status, "changed")
        line = ui.row(card, 6)
        if path in staged:
            ui.button(line, "Unstage", lambda: self.unstage([path])).pack(side="right")
            ui.badge(line, "Staged", "primary").pack(side="right", padx=ui.px(6))
        else:
            ui.button(line, "Stage", lambda: self.stage([path])).pack(side="right")
        mark = ui.label(line, th.KIND_SYMBOL[sign], th.KIND_TONE[sign], "bold")
        mark.configure(width=2)
        mark.pack(side="left")
        kind = change.get("kind")
        name = ui.label(line, path if change.get("noise") else change["filename"], kind if kind in ("sch", "pcb") else "foreground")
        name.pack(side="left")
        ui.tip(name, f"{path}, {status}")

    def _draw_repository(self, page, git) -> None:
        card = ui.card(page, "Repository")
        text, tone, hint = words.branch(git)
        line = ui.row(card)
        ui.badge(line, f"{text}  ▾", tone, self.switch, hint).pack(side="left")
        self._draw_commit(card, git["last_commit_hash"], git.get("last_commit") or "",
                          "This commit" if git.get("detached") else "Last commit")
        tip = git.get("tip_commit_hash")
        if git.get("detached") and tip and tip != git["last_commit_hash"]:
            self._draw_commit(card, tip, git.get("tip_commit") or "", "Latest commit")
        if git.get("detached"):
            return

        ahead, behind = git.get("ahead") or 0, git.get("behind") or 0
        if ahead and behind:
            ui.label(card, f"This branch and the remote have both moved on ({ahead} here, {behind} there). "
                     "Merge them with Git before you pull.", "warning", wrap=True).pack(fill="x", pady=(ui.px(8), 0))
        line = ui.row(card, th.SP_MD)
        ui.button(line, "Fetch", self.fetch, hint="Look for new commits on the remote").pack(side="left", padx=(0, ui.px(6)))
        if behind and not ahead:
            ui.button(line, f"Pull {words.count(behind, 'commit')}", self.pull, "primary").pack(side="left")
        if text := words.push(git):
            ui.button(line, text, self.push, "primary").pack(side="right")

    def _draw_commit(self, card, commit, subject, name) -> None:
        line = ui.row(card, th.SP_SM)
        known = bool(self.data.get("prism"))
        hint = f"{name}. Open it in Prism" if known else name
        act = (lambda: self.open_in_prism(commit)) if known else None
        chip = ui.badge(line, commit, command=act, hint=hint)
        chip.configure(font=ui.font("mono"))
        chip.pack(side="left", padx=(0, ui.px(8)))
        if known:
            ui.link(line, subject, act, hint).pack(side="left")
        else:
            ui.label(line, subject).pack(side="left")

    def _draw_stashes(self, page) -> None:
        if not (stashes := self.page.get("stashes")):
            return
        card = ui.card(page, "Stashes")
        for entry in stashes:
            line = ui.row(card, 6)
            ui.button(line, "Drop", lambda entry=entry: self.drop(entry), "danger", hint="Delete the stash").pack(side="right")
            ui.button(line, "Apply", lambda entry=entry: self.restore(entry, True), "ghost",
                      hint="Restore the changes and keep the stash").pack(side="right")
            ui.button(line, "Pop", lambda entry=entry: self.restore(entry, False),
                      hint="Restore the changes and remove the stash").pack(side="right")
            origin = f"from {entry['origin_branch']}, " if entry.get("origin_branch") else ""
            name = ui.label(line, entry.get("message") or "(no message)")
            name.pack(side="left")
            ui.tip(name, f"{entry.get('message') or '(no message)'}\n{origin}{entry.get('when') or ''}")

    def _draw_ignore(self, page) -> None:
        """A project without a .gitignore reports KiCad's own files as work forever."""
        state = self.page.get("ignore") or {}
        would, tracked = state.get("would_ignore") or [], state.get("already_tracked") or []
        if not state.get("is_repo") or state.get("has_gitignore") or not (would or tracked):
            return
        text = f"KiCad regenerates {words.count(len(would), 'file')} listed as uncommitted. A .gitignore hides them."
        if tracked:
            text += f" {len(tracked)} already committed, so still listed: {', '.join(tracked[:2])}."
        self._note(page, "Generated files", text, "Add .gitignore", self.add_ignore, "secondary")


def open_panel(root: tk.Tk, path: str, problem: str, logo: str) -> Panel:
    """Show the window, start the agent if needed, and offer the setup once."""
    panel = Panel(root, path, problem, logo)
    width, height = min(ui.px(600), root.winfo_screenwidth() - 40), min(ui.px(760), root.winfo_screenheight() - 100)
    root.geometry(f"{width}x{height}+{(root.winfo_screenwidth() - width) // 2}+{(root.winfo_screenheight() - height) // 3}")
    root.minsize(ui.px(480), ui.px(360))
    ui.dialogs.dark_title_bar(root)
    root.deiconify()
    root.lift()
    root.after(10, lambda: _first(panel))
    return panel


def _first(panel: Panel) -> None:
    try:
        saved = ui.wait(panel.root, lambda: AgentClient().settings())
    except AgentUnavailable:
        if not panel.start_agent():
            panel.load()
            return
        saved = panel.call(lambda: AgentClient().settings()) or {}
    if not (saved.get("settings") or {}).get(setup.MARKER):
        setup.Setup(panel.root, saved).run()
    panel.load()
