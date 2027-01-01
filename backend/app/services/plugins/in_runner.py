"""Runs in the output runner, on KiCad's own Python: says what is there, and builds a plugin.

    in_runner.py look
    in_runner.py build /in/steps/packages

``build`` has no network. A package without a wheel runs its own code here, so
nothing it writes is trusted outside. It leaves ``plugin.tar``, with the Python
packages, and ``plugin.json``, with the commands the plugin declares.
"""

from __future__ import annotations

import importlib.metadata
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import zipfile
from pathlib import Path

WORK = Path("/tmp/plugin")
MAX_STARTS = 50
LOAD = "import sys; sys.path.insert(0, sys.argv[1]); __import__(sys.argv[2])"


def look() -> dict:
    """Python, KiCad and the packages of the image, which a plugin doesn't need to bring."""

    kicad = subprocess.run(["kicad-cli", "version"], capture_output=True, text=True, check=False).stdout.strip()
    installed = {d.metadata["Name"]: d.version for d in importlib.metadata.distributions() if d.metadata["Name"]}
    return {
        "kicad": kicad,
        "glibc": platform.libc_ver()[1],
        "packages": installed,
        "markers": {
            "implementation_name": sys.implementation.name,
            "implementation_version": platform.python_version(),
            "os_name": os.name,
            "platform_machine": platform.machine(),
            "platform_python_implementation": platform.python_implementation(),
            "platform_release": platform.release(),
            "platform_system": platform.system(),
            "platform_version": platform.version(),
            "python_full_version": platform.python_version(),
            "python_version": ".".join(platform.python_version_tuple()[:2]),
            "sys_platform": sys.platform,
        },
    }


def _pip(packages: Path, target: Path, files: list[Path]) -> None:
    pip = next((packages / "builders").glob("pip-*.whl"))
    command = [sys.executable, f"{pip}/pip", "install", "--no-index", "--no-deps", "--no-cache-dir", "--no-input"]
    command += ["--disable-pip-version-check", "--no-warn-script-location", "--root-user-action", "ignore"]
    command += ["--find-links", str(packages / "builders"), "--target", str(target), *map(str, files)]
    done = subprocess.run(command, check=False)
    if done.returncode:
        raise SystemExit("The plugin's packages couldn't be installed")


def _unpack(archive: Path, folder: str, target: Path) -> None:
    """The files of a zip that isn't a Python package, where KiCad would put them."""

    with zipfile.ZipFile(archive) as packed:
        for info in packed.infolist():
            if not info.is_dir() and info.filename.startswith(folder):
                info.filename = info.filename[len(folder) :]
                path = Path(packed.extract(info, target))
                if _is_program(path):
                    path.chmod(0o755)  # A zip made on Windows doesn't say so.


def _load(site: Path, package: str) -> None:
    """Load a plugin as KiCad does when it starts. Some finish their installation then.

    One that needs KiCad's windows fails here, and that says nothing about its commands.
    """

    try:
        subprocess.run([sys.executable, "-B", "-c", LOAD, str(site), package], capture_output=True, timeout=60, check=False)
    except subprocess.TimeoutExpired:
        print("The plugin didn't finish loading")


def _is_program(path: Path) -> bool:
    """A file Linux itself can start: a native program, or a script that names its interpreter."""

    if path.suffix == ".py" or re.search(r"\.so(\.|$)", path.name):
        return False
    with path.open("rb") as file:
        return file.read(4).startswith((b"\x7fELF", b"#!"))


def _starts(site: Path) -> list[str]:
    """The files that look like programs, for the administrator to choose from.

    When none does, all the Python files: only the plugin's author knows, so nothing is ruled out here.
    """

    files = sorted((path for path in site.rglob("*") if path.is_file()), key=lambda path: (len(path.parts), path))
    python = [path for path in files if path.suffix == ".py" and path.name != "__init__.py"]
    main = re.compile(rb"^if +\(?__name__ *== *['\"]__main__", re.MULTILINE)
    programs = {path for path in python if path.name == "__main__.py" or main.search(path.read_bytes())}
    programs.update(path for path in files if _is_program(path))
    return [path.relative_to(site).as_posix() for path in files if path in (programs or python)][:MAX_STARTS]


def build(packages: Path) -> dict:
    shutil.rmtree(WORK, ignore_errors=True)
    site, main = WORK / "site", WORK / "main"
    site.mkdir(parents=True)
    main.mkdir()
    about = json.loads((packages / "plugin.json").read_text(encoding="utf-8"))
    libraries = sorted((packages / "libraries").iterdir())
    plugin = next((packages / "plugin").iterdir())
    if libraries:
        _pip(packages, site, libraries)
    if about["folder"] is None:
        _pip(packages, main, [plugin])
    else:
        _unpack(plugin, about["folder"], main / about["into"])
    declared = next(iter(importlib.metadata.distributions(path=[str(main)])), None)
    points = declared.entry_points.select(group="console_scripts") if declared else ()
    shutil.rmtree(main / "bin", ignore_errors=True)  # They name this folder. Prism writes its own.
    shutil.rmtree(site / "bin", ignore_errors=True)
    starts = [] if points else _starts(main)
    shutil.copytree(main, site, dirs_exist_ok=True)
    if about["into"]:
        _load(site, about["into"])
    everything = list(importlib.metadata.distributions(path=[str(site)]))
    with tarfile.open("plugin.tar", "w:gz", compresslevel=1) as packed:  # A plugin with scipy is 450 MB of files.
        packed.add(site, "site", filter=lambda info: info.replace(uid=0, gid=0, uname="", gname="", deep=False))
    return {
        "version": declared.version if declared else "",
        "commands": {point.name: point.value for point in points},
        "starts": starts,
        "packages": {d.metadata["Name"]: d.version for d in everything},
        "requires": [[d.metadata["Name"], need] for d in everything for need in d.requires or ()],
    }


if __name__ == "__main__":
    answer = look() if sys.argv[1] == "look" else build(Path(sys.argv[2]))
    Path("look.json" if sys.argv[1] == "look" else "plugin.json").write_text(json.dumps(answer), encoding="utf-8")
