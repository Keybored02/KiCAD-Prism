"""A KiCad Plugin and Content Manager repository with the Prism plugin.

KiCad installs and updates plugins from repositories: a JSON address people add once in
**Plugin and Content Manager → Manage**. This server is one. It offers the published version,
which ``kicad_plugin_updates`` keeps current, and the zips an operator puts in
``KICAD_PROJECTS_ROOT/.kicad-prism/kicad-plugin``.

KiCad finds a version by its number alone and takes the first match, whatever its
platform. One release has a zip for each system, so listing them all would hand a Linux
user the Windows one. KiCad says in its User-Agent which build it is, and only gets the
versions made for it.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import zipfile
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from app.core.config import settings

logger = logging.getLogger(__name__)

# The two Mac zips both say "macos" in their metadata, which has no word for the
# processor. tools/package_plugin.py puts it in the name.
_MAC_PROCESSOR = {"-macos-arm64": "arm64", "-macos-intel": "x64"}
_SYSTEMS = (("windows", "windows"), ("mac", "macos"), ("linux", "linux"))


@dataclass(frozen=True)
class KiCadBuild:
    system: str
    processor: str
    version: tuple[int, int]


def kicad_build(user_agent: str) -> KiCadBuild | None:
    """The KiCad that is asking, or None when it is something else.

    ``KiCad/10.0.4 (Windows 11 (build 26100), 64-bit edition;64 bit;64-bit) KiCad/...``
    """
    match = re.match(r"KiCad/\(?(\d+)\.(\d+)\S* \((.*)\)", user_agent)
    if not match:
        return None
    platform = match[3].lower()
    system = next((name for word, name in _SYSTEMS if word in platform), "")
    if not system:
        return None
    return KiCadBuild(system, "arm64" if ";arm 64-bit" in platform else "x64", (int(match[1]), int(match[2])))


def _parse(version: str, missing: int) -> tuple[int, int]:
    """KiCad reads "10" as 10.0 when it is a minimum, and as any 10 when it is a maximum."""
    major, _, minor = version.partition(".")
    return int(major), int(minor.split(".")[0]) if minor else missing


def _fits(version: dict, archive: Path, build: KiCadBuild) -> bool:
    if version.get("platforms") and build.system not in version["platforms"]:
        return False
    processor = next((name for label, name in _MAC_PROCESSOR.items() if label in archive.name), build.processor)
    if processor != build.processor:
        return False
    if build.version < _parse(version["kicad_version"], 0):
        return False
    return "kicad_version_max" not in version or build.version <= _parse(version["kicad_version_max"], 999)


@lru_cache(maxsize=64)
def _read(archive: Path, _modified: int, size: int) -> dict | None:
    """The package a zip describes, with its one version completed for a repository."""
    try:
        with zipfile.ZipFile(archive) as zipped:
            package = json.loads(zipped.read("metadata.json"))
            unpacked = sum(entry.file_size for entry in zipped.infolist())
        with archive.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        version = package["versions"][0]
        _parse(version["kicad_version"], 0), str(package["identifier"])
    except (OSError, zipfile.BadZipFile, ValueError, KeyError, IndexError, TypeError):
        logger.warning("%s is not a KiCad plugin package. It is left out.", archive.name)
        return None
    version.update(download_sha256=digest, download_size=size, install_size=unpacked)
    return package


def published_folder() -> Path:
    """Where the published version is kept, inside the operator's folder."""
    return Path(settings.KICAD_PROJECTS_ROOT).expanduser() / ".kicad-prism" / "kicad-plugin" / "published"


def archives() -> dict[str, Path]:
    """The zips this server has, by name. The operator's come before the published ones."""
    published = published_folder()
    paths = [path for folder in (published, published.parent) for path in sorted(folder.glob("*.zip"))]
    return {path.name: path for path in paths if path.is_file()}


def packages(address: str, build: KiCadBuild | None) -> list[dict]:
    """What to list. A caller that is not KiCad sees every version."""
    found: dict[str, dict] = {}
    for name, archive in archives().items():
        stat = archive.stat()
        package = _read(archive, stat.st_mtime_ns, stat.st_size)
        if package is None:
            continue
        version = package["versions"][0]
        if build and not _fits(version, archive, build):
            continue
        listed = found.setdefault(package["identifier"], {**package, "versions": []})
        listed["versions"].append({**version, "download_url": f"{address}/packages/{name}"})
    return list(found.values())


def changed_at() -> int:
    """When the zips last changed. KiCad reads the list again only when this moves."""
    paths = list(archives().values())
    return max((int(path.stat().st_mtime) for path in [*paths, *{path.parent for path in paths}]), default=0)
