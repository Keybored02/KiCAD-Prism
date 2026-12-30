"""What a package's file says about itself, read without running any of it.

A wheel and most source packages list what they need. Old source packages may
not: the build finds that out in the output runner (``jobs.py``).
"""

from __future__ import annotations

import json
import re
import tarfile
import tomllib
import zipfile
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from email.parser import HeaderParser
from pathlib import Path
from typing import Any, Literal

from packaging.requirements import InvalidRequirement, Requirement
from packaging.utils import InvalidWheelFilename, canonicalize_name, parse_wheel_filename

from app.core.errors import Invalid

MAX_TEXT_BYTES = 2 * 1024 * 1024
MAX_MEMBERS = 50_000
#: What pip uses to build a package that doesn't say.
OLD_BUILD = ("setuptools", "wheel")
_IDENTIFIER = re.compile(r"[a-zA-Z][a-zA-Z0-9.-]{0,98}[a-zA-Z0-9]")


@dataclass(frozen=True, slots=True)
class PackageFile:
    #: ``kicad`` is a package of KiCad's manager, ``files`` a zip with only Python files.
    kind: Literal["wheel", "source", "kicad", "files"]
    name: str = ""
    version: str = ""
    requires: tuple[str, ...] = ()
    builds_with: tuple[str, ...] = ()
    #: For ``kicad`` and ``files``: the folder of the zip to take, and where it goes.
    folder: str | None = None
    into: str = ""
    title: str = ""
    summary: str = ""
    license: str = ""
    homepage: str = ""
    #: The oldest and newest KiCad it says it works with.
    kicad: tuple[str, str] = ("", "")
    names: tuple[str, ...] = field(default=(), repr=False)


class _Archive:
    def __init__(self, opened: zipfile.ZipFile | tarfile.TarFile) -> None:
        self._opened = opened
        self._members: dict[str, Any] = {}
        entries = opened.infolist() if isinstance(opened, zipfile.ZipFile) else opened
        for entry in entries:
            if len(self._members) == MAX_MEMBERS:
                raise Invalid(f"The package has more than {MAX_MEMBERS} files")
            name = entry.filename if isinstance(entry, zipfile.ZipInfo) else entry.name
            if not (entry.is_dir() if isinstance(entry, zipfile.ZipInfo) else not entry.isfile()):
                self._members[name.removeprefix("./")] = entry
        self.names = tuple(self._members)

    def text(self, name: str) -> str:
        entry = self._members.get(name)
        if entry is None:
            return ""
        opened = self._opened
        source = opened.open(entry) if isinstance(opened, zipfile.ZipFile) else opened.extractfile(entry)
        assert source is not None
        with source:
            return source.read(MAX_TEXT_BYTES).decode("utf-8", errors="replace")

    def first(self, pattern: str) -> str:
        found = re.compile(pattern)
        return next((name for name in self.names if found.fullmatch(name)), "")


@contextmanager
def _open(path: Path) -> Iterator[_Archive]:
    try:
        opened: Any = zipfile.ZipFile(path) if zipfile.is_zipfile(path) else tarfile.open(path)
        with opened:
            yield _Archive(opened)
    except (tarfile.TarError, zipfile.BadZipFile, EOFError, OSError, RuntimeError, ValueError) as error:
        raise Invalid(f"{path.name} isn't a zip or a Python package") from error


def read(path: Path) -> PackageFile:
    """What ``path`` is, or ``Invalid``."""

    with _open(path) as archive:
        if path.suffix == ".whl":
            return _wheel(path, archive)
        if "metadata.json" in archive.names:
            return _kicad(archive)
        # One of GitHub's archives, or a source package, has everything in one folder.
        tops = {name.partition("/")[0] for name in archive.names}
        top = f"{tops.pop()}/" if len(tops) == 1 and any("/" in name for name in archive.names) else ""
        if {f"{top}pyproject.toml", f"{top}setup.py"} & set(archive.names):
            return _source(archive, top)
        if any(name.endswith(".py") for name in archive.names):
            requires = tuple(_lines(archive.text(f"{top}requirements.txt")))
            return PackageFile("files", folder=top, requires=requires, names=archive.names)
    raise Invalid(f"{path.name} has no Python file, so it isn't a plugin")


def _headers(text: str) -> dict[str, Any]:
    parsed = HeaderParser().parsestr(text)
    links = [str(link).partition(",")[2].strip() for link in parsed.get_all("Project-URL") or ()]
    homepage = str(parsed.get("Home-page") or "")
    return {
        "name": str(parsed.get("Name") or ""),
        "version": str(parsed.get("Version") or ""),
        "summary": str(parsed.get("Summary") or "")[:500],
        "license": str(parsed.get("License-Expression") or parsed.get("License") or "").partition("\n")[0][:100],
        "homepage": next((link for link in (homepage, *links) if link.startswith("https://")), ""),
        "requires": tuple(str(need) for need in parsed.get_all("Requires-Dist") or ()),
    }


def _wheel(path: Path, archive: _Archive) -> PackageFile:
    try:
        name = parse_wheel_filename(path.name)[0]
    except InvalidWheelFilename as error:
        raise Invalid(f"{path.name} isn't a wheel's name") from error
    found = _headers(archive.text(archive.first(r"[^/]+\.dist-info/METADATA")))
    if canonicalize_name(found["name"]) != name:
        raise Invalid(f"{path.name} isn't a wheel of {found['name'] or 'any package'}")
    return PackageFile("wheel", **found, names=archive.names)


def _source(archive: _Archive, top: str) -> PackageFile:
    listed = archive.text(archive.first(r"(?:[^/]+/)*[^/]+\.egg-info/requires\.txt"))
    info = archive.text(f"{top}PKG-INFO")
    found = _headers(info)
    try:
        project = tomllib.loads(archive.text(f"{top}pyproject.toml"))
    except tomllib.TOMLDecodeError as error:
        raise Invalid(f"The package's pyproject.toml can't be read: {error}") from error
    declared = project.get("project") or {}
    if not info:
        found.update({key: str(declared.get(key) or "") for key in ("name", "version")})
        found["summary"] = str(declared.get("description") or "")[:500]
    needs = found.pop("requires") or tuple(declared.get("dependencies") or ()) or tuple(_egg_requires(listed))
    builds = (project.get("build-system") or {}).get("requires") or OLD_BUILD
    return PackageFile("source", requires=needs, builds_with=tuple(map(str, builds)), names=archive.names, **found)


def _egg_requires(text: str) -> Iterator[str]:
    """Setuptools' own list: a requirement on each line, under ``[extra:marker]``."""

    extra, marker = "", ""
    for line in _lines(text):
        if line.startswith("["):
            extra, _, marker = line.strip("[]").partition(":")
        elif not extra:
            yield f"{line}; {marker}" if marker else line


def _lines(text: str) -> Iterator[str]:
    for line in text.splitlines():
        line = re.sub(r"(^|\s)#.*", "", line).strip()
        if line and not line.startswith("-"):
            yield line


def _kicad(archive: _Archive) -> PackageFile:
    try:
        about = json.loads(archive.text("metadata.json"))
        identifier, version = str(about["identifier"]), about["versions"][0]
        resources = about.get("resources") or {}
        kind = str(about.get("type") or "plugin")
        found = PackageFile(
            "kicad",
            name=identifier,
            version=str(version["version"]),
            requires=tuple(_lines(archive.text("plugins/requirements.txt"))),
            folder="plugins/",
            # KiCad's name for the folder. Some plugins import themselves by it.
            into=re.sub(r"[^a-zA-Z0-9]", "_", identifier),
            title=str(about.get("name") or identifier)[:120],
            summary=str(about.get("description") or "")[:500],
            license=str(about.get("license") or "")[:100],
            homepage=next((str(link) for link in resources.values() if str(link).startswith("https://")), ""),
            kicad=(str(version.get("kicad_version") or ""), str(version.get("kicad_version_max") or "")),
            names=archive.names,
        )
    except (ValueError, KeyError, IndexError, TypeError, AttributeError) as error:
        raise Invalid("The package's metadata.json isn't one of KiCad's") from error
    if kind != "plugin" or not _IDENTIFIER.fullmatch(identifier):
        raise Invalid(f"{found.title} is a {kind} for KiCad, not a plugin" if kind != "plugin" else "The package's identifier can't be used")
    if not any(name.startswith("plugins/") and name.endswith(".py") for name in archive.names):
        raise Invalid(f"{found.title} has no Python file, so it isn't a plugin Prism can run")
    return found


def requirement(text: str, by: str) -> Requirement:
    try:
        needed = Requirement(text)
    except InvalidRequirement as error:
        raise Invalid(f"{by} asks for {text!r}, which isn't a package's name and version") from error
    if needed.url:
        raise Invalid(f"{by} needs {needed.name} from an address of its own. Prism only installs packages from PyPI")
    return needed
