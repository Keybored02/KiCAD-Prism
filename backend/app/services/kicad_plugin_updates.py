"""Getting new versions of the KiCad plugin, for this server to offer.

The plugin and Prism have their own versions and releases, so a plugin comes out between two
releases of Prism too. The worker looks for the newest ``kicad-plugin-v*`` release on GitHub and
keeps its zips where ``kicad_plugin_repository`` lists them. A server that cannot reach GitHub
keeps what it has.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import urllib.request

from app.core.config import settings
from app.services.file_lock import exclusive_lock
from app.services.kicad_plugin_repository import published_folder

logger = logging.getLogger(__name__)

RELEASES = "https://api.github.com/repos/krishna-swaroop/KiCAD-Prism/releases?per_page=100"
_TAG = re.compile(r"kicad-plugin-v(\d+)\.(\d+)\.(\d+)")
_ZIP = re.compile(r"kicad-prism-[\w.-]+\.zip")
#: A zip is about 30 MB, most of it the agent.
_MAX_BYTES = 200 * 1024 * 1024


def _read(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "kicad-prism"})
    with urllib.request.urlopen(request, timeout=120) as response:
        content = response.read(_MAX_BYTES + 1)
    if len(content) > _MAX_BYTES:
        raise ValueError(f"{url} is too large")
    return content


def _newest() -> dict[str, str]:
    """The address of each file of the newest release, by name. Empty when none is out."""
    found = {
        tuple(int(part) for part in match.groups()): release
        for release in json.loads(_read(RELEASES))
        if not release["draft"] and not release["prerelease"] and (match := _TAG.fullmatch(release["tag_name"]))
    }
    return {asset["name"]: asset["browser_download_url"] for asset in found[max(found)]["assets"]} if found else {}


def check() -> list[str]:
    """Get the newest version unless it is here. Returns the names of the files that are new."""
    if not settings.PRISM_KICAD_PLUGIN_UPDATES:
        return []
    files = _newest()
    if "SHA256SUMS" not in files:
        return []
    listed = [line.split() for line in _read(files["SHA256SUMS"]).decode().splitlines() if line.strip()]
    checksums = {name: digest for digest, name in listed if _ZIP.fullmatch(name)}
    # A release whose files are still arriving is for the next check.
    if not checksums or checksums.keys() - files.keys():
        return []

    folder = published_folder()
    folder.mkdir(parents=True, exist_ok=True)
    with (folder / ".lock").open("a+b") as handle, exclusive_lock(handle):
        missing = [name for name in checksums if not (folder / name).is_file()]
        for name in missing:
            content = _read(files[name])
            if hashlib.sha256(content).hexdigest() != checksums[name]:
                raise ValueError(f"{name} does not match its checksum")
            (folder / f"{name}.part").write_bytes(content)
        # KiCad sees the version once it is whole, and only then the one before goes.
        for name in missing:
            (folder / f"{name}.part").replace(folder / name)
        for path in folder.glob("*.zip"):
            if path.name not in checksums:
                path.unlink()
    if missing:
        logger.info("KiCad plugin: %s", ", ".join(missing))
    return missing
