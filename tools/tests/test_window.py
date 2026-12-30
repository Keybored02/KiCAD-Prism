"""The window KiCad 11 opens: what it says, and that a second click reuses it."""

import json
import socket
import subprocess
import sys
from pathlib import Path

import pytest

from prism_agent import window
from prism_agent.window import words

TOOLS = Path(__file__).resolve().parents[1]


# -- one window ---------------------------------------------------------------


@pytest.fixture
def config(tmp_path, monkeypatch):
    monkeypatch.setattr(window.discovery, "config_dir", lambda: tmp_path)
    return tmp_path


def test_a_second_click_hands_its_project_to_the_open_window(config):
    shown = []
    listener = window._listen(lambda *project: shown.append(project))
    try:
        assert window._show_running("/work/a.kicad_pro", "")
        assert window._show_running("", "API off")
    finally:
        listener.close()
    assert shown == [("/work/a.kicad_pro", ""), ("", "API off")]


def test_a_window_that_died_does_not_stop_a_new_one(config):
    assert not window._show_running("/work/a.kicad_pro", "")
    with socket.create_server(("127.0.0.1", 0)) as gone:
        port = gone.getsockname()[1]
    left = {"port": port, "key": "x", "pid": 0}
    (config / window.FILE).write_text(json.dumps(left), encoding="utf-8")
    assert not window._show_running("/work/a.kicad_pro", "")


def test_a_wrong_key_is_refused_and_the_window_goes_on(config):
    shown = []
    listener = window._listen(lambda *project: shown.append(project))
    try:
        file = config / window.FILE
        good = file.read_text(encoding="utf-8")
        file.write_text(json.dumps({**json.loads(good), "key": "wrong"}), encoding="utf-8")
        assert not window._show_running("/work/a.kicad_pro", "")
        file.write_text(good, encoding="utf-8")
        assert window._show_running("/work/b.kicad_pro", "")
    finally:
        listener.close()
    assert shown == [("/work/b.kicad_pro", "")]


# -- the plugin's modules, without KiCad --------------------------------------


def test_the_plugin_package_imports_without_kicad():
    """The window uses the plugin's client and launcher, where pcbnew and wx do not exist."""
    code = "import kicad_plugin.agent_client, kicad_plugin.agent_launcher, sys; sys.exit('wx' in sys.modules)"
    subprocess.run([sys.executable, "-c", code], cwd=TOOLS, check=True)


# -- what it says -------------------------------------------------------------


@pytest.mark.parametrize(
    ("git", "text"),
    [
        ({"ahead": 1, "has_upstream": True}, "Push 1 commit"),
        ({"ahead": 3, "has_upstream": True}, "Push 3 commits"),
        ({"ahead": 2, "behind": 1, "has_upstream": True}, ""),
        ({"has_upstream": True}, ""),
        ({"unpublished": 2}, "Publish 2 commits"),
        ({}, "Publish branch"),
        ({"ahead": 2, "detached": True}, ""),
    ],
)
def test_push_button(git, text):
    assert words.push(git) == text


def test_commit_button_follows_what_is_staged():
    assert words.commit([], []) == ("Commit all changes", False)
    assert words.commit([], [1]) == ("Commit all changes", True)
    assert words.commit([1, 2], [3]) == ("Commit 2 files", True)


def test_an_older_commit_shows_the_branch_that_has_it():
    git = {"detached": True, "on_branches": ["main", "dev"]}
    assert words.branch(git)[:2] == ("main", "warning")
    assert words.commit_branch(git) == "main"
    assert words.branch({"detached": True})[0] == "detached"


def test_dots():
    assert [dot[:2] for dot in words.dots(None, "down", None)] == [("Agent", "destructive")]
    data = {"git": {"last_commit_hash": "abc"}, "prism": {"id": "x"}, "library": {"linked": True}}
    assert [dot[1] for dot in words.dots({"version": "1"}, "up", data)] == ["success"] * 4
    data = {"git": {}, "library": {"stale": True, "linked_url": "http://old"}}
    assert [dot[1] for dot in words.dots({"version": "1"}, "down", data)] == [
        "success",
        "warning",
        "muted_fg",
        "warning",
    ]


def test_people_names_both_identities():
    data = {"user": {"email": "a@example.com"}, "git": {"user_name": "A", "user_email": "b@example.com"}}
    assert words.people(data) == ("a@example.com", "Prism: a@example.com\nGit: A <b@example.com>")
    assert words.people({})[0] == "Guest"


# -- drawing it ---------------------------------------------------------------


def test_the_page_draws_without_an_agent(monkeypatch):
    """Only where there is a display: a CI runner on Linux has none."""
    tk = pytest.importorskip("tkinter")
    from prism_agent.window import panel, ui

    monkeypatch.setattr(panel.Panel, "load", lambda self, quiet=False: None)
    try:
        root = ui.start("Prism")
    except tk.TclError as exc:
        pytest.skip(str(exc))
    root.withdraw()
    try:
        page = panel.open_panel(root, "", "", str(TOOLS / "prism_agent" / "assets" / "prism-256.png"))
        page.page = {"health": None, "error": "The Prism agent is not running."}
        page.render()
        texts = []

        def walk(widget):
            if isinstance(widget, tk.Label):
                texts.append(widget["text"])
            for child in widget.winfo_children():
                walk(child)

        walk(root)
        assert "The Prism agent is not running." in texts and "Start agent" in texts
    finally:
        root.destroy()
