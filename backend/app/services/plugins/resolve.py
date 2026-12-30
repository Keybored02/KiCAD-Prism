"""Choose the packages a plugin needs, for the Python of the output runner.

pip can choose them too, but it runs a source package's code to learn what it
needs. Here nothing runs: a package's file says it (``packages.py``).

The newest version that everybody accepts wins. When a package asks for less
than what was already chosen, the search starts over knowing that.
"""

from __future__ import annotations

import shutil
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

from packaging.requirements import Requirement
from packaging.specifiers import InvalidSpecifier, SpecifierSet
from packaging.tags import Tag, compatible_tags, cpython_tags
from packaging.utils import canonicalize_name, parse_wheel_filename
from packaging.version import InvalidVersion, Version

from app.core.errors import Invalid
from app.services.plugins import online, packages
from app.services.plugins.online import RemoteFile

MAX_PACKAGES = 100
MAX_ROUNDS = 20
#: The names old packages use for the older glibc versions.
_OLD_NAMES = {17: "manylinux2014", 12: "manylinux2010", 5: "manylinux1"}


@dataclass(frozen=True, slots=True)
class System:
    """The Python of the output runner, as ``in_runner.look`` describes it."""

    kicad: str
    python: tuple[int, int]
    tags: Mapping[Tag, int]
    markers: Mapping[str, str]
    #: In KiCad's image already, such as wxPython.
    installed: Mapping[str, Version]

    @classmethod
    def of(cls, look: Mapping[str, Any]) -> System:
        markers = {str(key): str(value) for key, value in look["markers"].items()}
        major, minor = map(int, markers["python_version"].split("."))
        installed = {}
        for name, version in look["packages"].items():
            try:
                installed[canonicalize_name(name)] = Version(version)
            except InvalidVersion:
                continue
        platforms = _platforms(str(look["glibc"]), markers["platform_machine"])
        abi = f"cp{major}{minor}"
        tags = [
            *cpython_tags((major, minor), [abi], platforms),
            *compatible_tags((major, minor), abi, platforms),
        ]
        return cls(str(look["kicad"]), (major, minor), {tag: rank for rank, tag in enumerate(tags)}, markers, installed)


def _platforms(glibc: str, machine: str) -> list[str]:
    newest = int(glibc.split(".")[1])
    names = []
    for minor in range(newest, 4, -1):
        names.append(f"manylinux_2_{minor}_{machine}")
        if minor in _OLD_NAMES:
            names.append(f"{_OLD_NAMES[minor]}_{machine}")
    return [*names, f"linux_{machine}"]


@dataclass(frozen=True, slots=True)
class _Asked:
    needed: Requirement
    by: str


def _text(asked: Iterable[_Asked]) -> str:
    return ", ".join(dict.fromkeys(f"{one.by} needs {one.needed.specifier or 'any version'}" for one in asked))


class Resolver:
    def __init__(
        self,
        system: System,
        downloads: online.Downloads,
        *,
        list_files: Callable[[str], list[dict[str, Any]]] = online.pypi_files,
        cancel: Callable[[], None] = lambda: None,
    ) -> None:
        self._system, self._downloads, self._list, self._cancel = system, downloads, list_files, cancel
        self._listed: dict[str, dict[Version, list[RemoteFile]]] = {}
        self._read: dict[str, packages.PackageFile] = {}

    def read(self, file: RemoteFile) -> packages.PackageFile:
        if file.sha256 not in self._read:
            self._read[file.sha256] = packages.read(self._downloads.path(file))
        return self._read[file.sha256]

    def resolve(self, wanted: Iterable[Requirement], by: str, *, build: bool = False) -> dict[str, RemoteFile]:
        """A file for each package that ``by`` needs. With ``build``, only wheels, to build other packages with."""

        first = [_Asked(needed, by) for needed in wanted]
        known: dict[str, dict[str, _Asked]] = defaultdict(dict)
        for _round in range(MAX_ROUNDS):
            chosen, conflict = self._round(first, known, build)
            if not conflict:
                return {name: file for name, file in chosen.items() if file is not None}
        raise Invalid(f"No set of versions fits all that {by} needs")

    def only(self, needed: Requirement) -> RemoteFile:
        """The newest file of one package, without what it needs."""

        file = self._choose(canonicalize_name(needed.name), [_Asked(needed, "The administrator")], False)
        if file is None:
            raise Invalid(f"KiCad's image already has {needed.name}")
        return file

    def _round(
        self, first: list[_Asked], known: dict[str, dict[str, _Asked]], build: bool
    ) -> tuple[dict[str, RemoteFile | None], bool]:
        chosen: dict[str, RemoteFile | None] = {}
        seen: set[tuple[str, str]] = set()
        waiting, conflict = list(first), False
        while waiting:
            self._cancel()
            asked = waiting.pop(0)
            needed, name = asked.needed, canonicalize_name(asked.needed.name)
            if needed.marker and not needed.marker.evaluate({**self._system.markers, "extra": ""}):
                continue
            known[name][f"{asked.by} {needed.specifier}"] = asked
            if name not in chosen:
                chosen[name] = self._choose(name, list(known[name].values()), build)
                if len(chosen) > MAX_PACKAGES:
                    raise Invalid(f"It needs more than {MAX_PACKAGES} packages")
            file = chosen[name]
            version = Version(file.version) if file else self._system.installed[name]
            conflict = conflict or not needed.specifier.contains(version, prereleases=True)
            if file is None:
                continue
            for extra in {"", *needed.extras} - {extra for one, extra in seen if one == name}:
                seen.add((name, extra))
                waiting += self._needs(file, extra)
        return chosen, conflict

    def _needs(self, file: RemoteFile, extra: str) -> list[_Asked]:
        found = []
        for text in self.read(file).requires:
            needed = packages.requirement(text, file.name)
            if extra:  # Without it, the marker is checked with the others.
                if not needed.marker or not needed.marker.evaluate({**self._system.markers, "extra": extra}):
                    continue
                needed.marker = None
            found.append(_Asked(needed, file.name))
        return found

    def _choose(self, name: str, asked: list[_Asked], build: bool) -> RemoteFile | None:
        """The newest version everybody accepts. None is the one KiCad's image has."""

        everybody = SpecifierSet(",".join(str(one.needed.specifier) for one in asked if one.needed.specifier))
        installed = self._system.installed.get(name)
        if installed is not None and not build and everybody.contains(installed, prereleases=True):
            return None
        if name not in self._listed:
            self._listed[name] = self._usable(name)
        usable = {version: files for version, files in self._listed[name].items() if not build or _wheels(files)}
        fitting = sorted(everybody.filter(usable), reverse=True)
        if not fitting:
            if not self._listed[name]:
                raise Invalid(f"PyPI has no {name} for Python {'.'.join(map(str, self._system.python))} on this system")
            raise Invalid(f"No version of {name} fits: {_text(asked)}")
        files = usable[fitting[0]]
        return self._downloads.get((_wheels(files) if build else files)[0])

    def _usable(self, name: str) -> dict[Version, list[RemoteFile]]:
        """The files that work on this system for each version, the best first."""

        found: dict[Version, list[tuple[int, RemoteFile]]] = defaultdict(list)
        for one in self._list(name):
            version = online.version_of(one["filename"])
            file = online.pypi_file(name, version, one) if version and not one.get("yanked") else None
            if file is None or not self._fits_python(one.get("requires-python")):
                continue
            if not file.filename.endswith(".whl"):
                rank = len(self._system.tags) + (not file.filename.endswith(".tar.gz"))
            else:
                ranks = [self._system.tags.get(tag) for tag in parse_wheel_filename(file.filename)[3]]
                if not (usable := [rank for rank in ranks if rank is not None]):
                    continue
                rank = min(usable)
            found[Version(version)].append((rank, file))
        return {version: [file for _rank, file in sorted(files, key=lambda one: one[0])] for version, files in found.items()}

    def _fits_python(self, asked: object) -> bool:
        try:
            return not asked or SpecifierSet(str(asked)).contains(self._system.markers["python_full_version"], prereleases=True)
        except InvalidSpecifier:
            return True


def _wheels(files: list[RemoteFile]) -> list[RemoteFile]:
    return [file for file in files if file.filename.endswith(".whl")]


def builders(resolver: Resolver, files: Iterable[RemoteFile]) -> list[RemoteFile]:
    """pip, and what the packages without a wheel are built with."""

    needs = [packages.requirement("pip", "Prism")]
    for file in files:
        about = resolver.read(file)
        if about.kind == "source":
            needs += [packages.requirement(text, file.name) for text in about.builds_with]
    found = resolver.resolve(needs, "The build", build=True)
    return [replace(file, role="builders") for file in found.values()]


def missing(answer: Mapping[str, Any], system: System) -> list[Requirement]:
    """What the installed packages need and isn't there. Old source packages only say it once built."""

    there = dict(system.installed)
    for name, version in answer["packages"].items():
        try:
            there[canonicalize_name(name)] = Version(version)
        except InvalidVersion:
            continue
    found = []
    for by, text in answer["requires"]:
        needed = packages.requirement(text, by)
        if needed.marker and not needed.marker.evaluate({**system.markers, "extra": ""}):
            continue
        version = there.get(canonicalize_name(needed.name))
        if version is None or not needed.specifier.contains(version, prereleases=True):
            needed.marker = None
            found.append(needed)
    return found


def place(files: Iterable[RemoteFile], downloads: online.Downloads, folder: Path) -> None:
    """Copy each file to the folder of its role, where the build looks for it."""

    for role in ("plugin", "libraries", "builders"):
        (folder / role).mkdir(parents=True)
    for file in files:
        shutil.copyfile(downloads.path(file), folder / file.role / file.filename)
