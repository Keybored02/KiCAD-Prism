"""Give workflows the commands of the plugins they use.

A workflow gets the plugins whose commands its steps or its files name, and no
other. So the versions kept with a run are all that it could start.

Each command is a small program that adds only its own plugin's packages, so
two plugins can need different versions of the same one.
"""

from __future__ import annotations

import re
import tarfile
from collections.abc import Mapping, Sequence
from dataclasses import replace
from pathlib import Path
from typing import Any

from app.services.design_bundle.kicad_steps import KicadStepFailed, worker_kicad_version
from app.services.output_runner.client import COMMANDS_PATH, PLUGINS_DIR
from app.services.plugins import store
from app.services.workflows import store as workflows
from app.services.workflows.definition import WorkflowDefinition
from app.services.workflows.source import Source

#: Nobody looks at a window here. Interactive HTML BOM opens one without this.
ENVIRONMENT = {"PATH": COMMANDS_PATH, "INTERACTIVE_HTML_BOM_NO_DISPLAY": "1"}

_COMMAND = """#!/usr/bin/python3 -I
import os, re, runpy, sys
problem, site, name, target, python = {facts!r}
if not problem and sys.version_info[:2] != python:
    problem = "It was installed for another version of Python. An administrator has to install it again."
if problem:
    sys.exit(f"{{name}}: {{problem}}")
os.environ["PYTHONPATH"] = site
sys.path.insert(0, site)
sys.argv[0] = name
path = os.path.join(site, target)
if target.endswith(".py"):
    sys.argv[0] = path
    # Its own folder and those above it, up to the plugin's: some files import from one, some from another.
    parts = target.split("/")[:-1]
    folders = [os.path.join(site, *parts[:count]) for count in range(len(parts), 0, -1)]
    with open(path, "rb") as file:
        relative = re.search(rb"^[ \\t]*from[ \\t]+[.]", file.read(), re.MULTILINE)
    if relative:  # "from .thread import ..." only works in a module of its package, as "python -m" starts it.
        sys.path += folders
        runpy.run_module(".".join([*parts, os.path.basename(path)[:-3]]), run_name="__main__", alter_sys=True)
    else:
        sys.path[:0] = folders
        runpy.run_path(path, run_name="__main__")
elif ":" not in target:
    os.execv(path, [path, *sys.argv[1:]])
else:
    module, _, function = target.partition(":")
    __import__(module)
    start = sys.modules[module]
    for part in function.split("."):
        start = getattr(start, part)
    sys.exit(start())
"""


def used_by(definition: WorkflowDefinition) -> list[dict[str, Any]]:
    """The plugins ``definition`` names, at the version in use now."""

    texts = [step.command for step in definition.steps]
    plugins = store.in_use()
    if not plugins:
        return []
    texts += [
        workflows.file_content(definition, file.sha256)[1].decode("utf-8", errors="ignore") for file in definition.files
    ]
    return [plugin for plugin in plugins if any(_names(text, plugin["commands"]) for text in texts)]


def _names(text: str, commands: Mapping[str, str]) -> bool:
    words = "|".join(map(re.escape, commands))
    return bool(words and re.search(rf"(?<![\w.-])(?:{words})(?![\w-]|\.\w)", text))


def stage(plugins: Sequence[Mapping[str, Any]], folder: Path) -> None:
    """Write the installed plugins and their commands in ``folder``.

    It is the runner's memory: a plugin has thousands of small files, which take minutes on a slow disk.
    """

    commands = folder / "bin"
    commands.mkdir(parents=True)
    for plugin in plugins:
        version = store.version(plugin["id"], plugin["digest"])
        archive = store.installed_file(plugin["id"], plugin["digest"])
        problem, python = "", (0, 0)
        if version is None or not archive.is_file():
            problem = f"{plugin['name']} {plugin['version']} isn't on this server. An administrator has to install it again."
        else:
            python = tuple(map(int, version["about"]["python"].split(".")))
            with tarfile.open(archive) as packed:
                packed.extractall(folder / plugin["id"], filter=_readable)
        for name, target in plugin["commands"].items():
            (commands / name).write_text(command(problem, plugin["id"], name, target, python), encoding="utf-8", newline="\n")
            (commands / name).chmod(0o755)


def _readable(entry: tarfile.TarInfo, folder: str) -> tarfile.TarInfo:
    """Python's own safe filter, with files that the runner's user can read."""

    entry = tarfile.data_filter(entry, folder)
    return entry.replace(mode=0o755 if entry.isdir() or (entry.mode or 0) & 0o100 else 0o644, deep=False)


def command(problem: str, plugin: str, name: str, target: str, python: tuple[int, ...]) -> str:
    """The program that starts a command, or says why it can't."""

    return _COMMAND.format(facts=(problem, f"{PLUGINS_DIR}/{plugin}/site", name, target, python))


def with_commands(source: Source, plugins: Sequence[Mapping[str, Any]]) -> Source:
    """``source`` for steps that can start the commands of ``plugins``."""

    return replace(source, environment={**source.environment, **ENVIRONMENT}) if plugins else source


def server_kicad() -> str:
    """The KiCad of this server's image, which the output runner has too. Empty when there is none."""

    try:
        return worker_kicad_version()
    except KicadStepFailed:
        return ""


def _numbers(version: str) -> tuple[int, ...]:
    return tuple(map(int, re.findall(r"\d+", version)[:3]))


def fits(kicad: str, wanted: Sequence[str]) -> bool:
    """Whether a KiCad is in a package's range. Its last version ``9`` also means 9.1."""

    here, (oldest, newest) = _numbers(kicad), map(_numbers, wanted)
    return not here or (here >= oldest and (not newest or here[: len(newest)] <= newest))


def kicad_range(wanted: Sequence[str]) -> str:
    oldest, newest = wanted
    if oldest == newest:
        return f"KiCad {oldest}"
    if oldest and newest:
        return f"KiCad {oldest} to {newest}"
    return f"KiCad {oldest} or later" if oldest else f"KiCad {newest} or earlier"


def locked(plugins: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """For a release's evidence: every file of each plugin, with its version and hash."""

    found = []
    for plugin in plugins:
        version = store.version(plugin["id"], plugin["digest"])
        found.append({**plugin, "files": version["files"] if version else []})
    return found
