"""KiCad-Prism plugin: registers the pcbnew toolbar action.

KiCad imports this package from its plugin directory and calls register() on any
ActionPlugin it finds. The plugin itself is a thin UI, all the real work (git,
project lookup, backend calls) lives in the tray agent, which runs whether or not
KiCad is open. See tools/README.md.

KiCad 8 to 10 only: KiCad 11 has neither pcbnew nor wx. Its window is in
prism_agent/window, which imports the modules here that need neither.
"""

from __future__ import annotations

import os
import sys


def _purge_stale_bytecode() -> None:
    """Delete a __pycache__ left behind by a PREVIOUS install of this plugin.

    THE bug this exists for: a PCM update overwrites our .py files but leaves the old
    install's __pycache__ alone, because it only touches files the new package
    contains. Python then decides the cache is current and imports it, so KiCad runs
    the version you just replaced. Observed on a 0.5.0 -> 0.5.1 update: version.py said
    0.5.1, version.cpython-311.pyc said 0.5.0, and the plugin reported itself as 0.5.0.
    Silent, and it makes every other version check meaningless.

    Python invalidates bytecode by comparing the source's mtime to the one recorded in
    the .pyc, which normally catches this. It does not here: PCM restores the zip's
    timestamps, so the freshly written .py can carry an mtime the old .pyc already
    knows about.

    So compare against our own VERSION instead. version.py is rewritten by every
    update, and a .pyc older than it cannot have been built from it. Runs before the
    first submodule import, since after that the stale code is already loaded.

    Best effort: a read-only directory or a locked file is not worth failing an import
    over, and the worst case is the behaviour we already have.
    """
    here = os.path.dirname(os.path.realpath(__file__))
    cache = os.path.join(here, "__pycache__")
    if not os.path.isdir(cache):
        return

    try:
        source = os.path.getmtime(os.path.join(here, "version.py"))
    except OSError:
        return

    for name in os.listdir(cache):
        if not name.endswith(".pyc"):
            continue
        path = os.path.join(cache, name)
        try:
            if os.path.getmtime(path) < source:
                os.remove(path)
        except OSError:
            pass  # locked or gone; the import below still works, just not faster


_purge_stale_bytecode()


def _log_native_crashes() -> None:
    """Write the Python stack to plugin-crash.log if KiCad dies inside our code.

    A wx call on a window whose C++ side is already gone takes KiCad down with an
    access violation, not a Python exception, so nothing reaches a traceback and the
    Windows crash dump holds no Python frames. faulthandler prints every thread's
    Python stack at the moment of the fault, which names the handler that did it.

    The file sits beside the agent's settings for this profile. Opened once and kept
    open, since faulthandler writes to the descriptor from inside the crash. Best
    effort: no log is no worse than before.
    """
    import faulthandler

    try:
        from .agent_client import _config_dir

        os.makedirs(_config_dir(), exist_ok=True)
        log = open(  # noqa: SIM115 - must outlive this function
            os.path.join(_config_dir(), "plugin-crash.log"), "a", encoding="utf-8"
        )
        faulthandler.enable(file=log, all_threads=True)
        globals()["_crash_log"] = log
    except (OSError, RuntimeError, ValueError):
        pass


try:
    from .action import PrismPlugin
except ImportError as exc:
    if exc.name not in ("pcbnew", "wx"):
        raise
else:
    _log_native_crashes()
    PrismPlugin().register()
