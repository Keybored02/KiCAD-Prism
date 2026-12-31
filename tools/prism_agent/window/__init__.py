"""The agent's own window: what the KiCad 11 toolbar button opens.

KiCad 11 has no Python and no wxPython to draw in, so the plugin there is only this
program with `--window`. It is a separate short-lived process from the agent, and talks
to it over the same loopback API the older plugin uses.
"""

from __future__ import annotations

import json
import logging
import os
import secrets
import sys
import threading
import time
from multiprocessing.connection import Client, Listener
from pathlib import Path

from .. import discovery, kicad_api

log = logging.getLogger(__name__)

FILE = "window.json"


def run(path: str, logo: Path) -> int:
    """Open the window on `path`, or on the project open in the KiCad that started us."""
    _silence()
    problem = ""
    if not path:
        try:
            path = kicad_api.open_project()
        except kicad_api.KiCadError as exc:
            log.warning("%s", exc)
            problem = str(exc)
    if _show_running(path, problem):
        return 0

    from . import panel, ui

    root = ui.start("Prism")
    window = panel.open_panel(root, path, problem, str(logo))
    listener = _listen(lambda *project: window.post(lambda: _raise(root, window, project)))
    try:
        root.mainloop()
    finally:
        if listener:
            listener.close()
            (discovery.config_dir() / FILE).unlink(missing_ok=True)
    return 0


def _silence() -> None:
    """KiCad shows anything a plugin prints as a warning, and Tk and its libraries print."""
    try:
        nowhere = os.open(os.devnull, os.O_WRONLY)
        for stream in (1, 2):
            os.dup2(nowhere, stream)
        os.close(nowhere)
    except OSError:
        pass
    sys.stdout = sys.stderr = open(os.devnull, "w", encoding="utf-8")  # noqa: SIM115 - for the whole run


# -- one window ---------------------------------------------------------------


def _show_running(path: str, problem: str) -> bool:
    """Is a window already open? Then it comes to the front with this project."""
    try:
        there = json.loads((discovery.config_dir() / FILE).read_text(encoding="utf-8"))
        if sys.platform == "win32":
            import ctypes

            # Windows lets only the program just started by a click take the front.
            ctypes.windll.user32.AllowSetForegroundWindow(there["pid"])
        with Client(("127.0.0.1", there["port"]), authkey=there["key"].encode()) as link:
            link.send_bytes(json.dumps([path, problem]).encode())
            return link.poll(3) and link.recv_bytes() == b"ok"
    except Exception:  # noqa: BLE001 - no window, or one that died: open ours
        return False


def _listen(show):
    key = secrets.token_hex(16)
    try:
        listener = Listener(("127.0.0.1", 0), authkey=key.encode())
        discovery.write_private(FILE, {"port": listener.address[1], "key": key, "pid": os.getpid()})
    except OSError:
        log.warning("a second click will open a second window", exc_info=True)
        return None

    def serve():
        while True:
            try:
                with listener.accept() as link:
                    path, problem = json.loads(link.recv_bytes())
                    show(str(path), str(problem))
                    link.send_bytes(b"ok")
            except Exception:  # noqa: BLE001 - a wrong key or half a message is not ours to answer
                log.debug("ignored a message", exc_info=True)
                time.sleep(0.1)

    threading.Thread(target=serve, daemon=True).start()
    return listener


def _raise(root, window, project) -> None:
    root.deiconify()
    root.lift()
    root.focus_force()
    if root.grab_current() is None:
        window.show(*project)
