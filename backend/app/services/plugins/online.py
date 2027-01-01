"""Where plugins and their packages come from: PyPI, GitHub's releases and KiCad's kind of repository.

Requests go through the client that supply providers use: https only, to
addresses that are public when they are checked. A file is written only when
its SHA-256 is the one that was announced.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Callable, Collection
from dataclasses import asdict, dataclass, replace
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote, urlsplit

from packaging.utils import (
    InvalidSdistFilename,
    InvalidWheelFilename,
    canonicalize_name,
    parse_sdist_filename,
    parse_wheel_filename,
)
from packaging.specifiers import InvalidSpecifier, SpecifierSet
from packaging.version import InvalidVersion, Version

from app.core.errors import Invalid
from app.services.supply.http_client import HttpResponse, SafeHttpClient
from app.services.supply.providers import base as http

MAX_FILE_BYTES = 100 * 1024 * 1024
#: For a plugin and all it needs.
MAX_BYTES = 300 * 1024 * 1024
MAX_LIST_BYTES = 40 * 1024 * 1024
MAX_VERSIONS = 50
PYPI, GITHUB = "https://pypi.org", "https://github.com"
_AGENT = {"User-Agent": "KiCAD-Prism"}
_SHA256 = re.compile(r"[0-9a-f]{64}")


@dataclass(frozen=True, slots=True)
class RemoteFile:
    name: str
    version: str
    filename: str
    #: Empty for an uploaded file.
    url: str
    #: Empty until it is downloaded, for a file nobody announced the hash of.
    sha256: str
    size: int = 0
    role: Literal["plugin", "libraries", "builders"] = "libraries"

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True, slots=True)
class Release:
    version: str
    published: str
    files: tuple[RemoteFile, ...]
    prerelease: bool = False


def _request(url: str, accept: str, max_bytes: int, asked: str, private_hosts: Collection[str] = ()) -> HttpResponse:
    client = SafeHttpClient(
        None, max_bytes=max_bytes, max_redirects=5, timeout=(10.0, 60.0), private_hosts=private_hosts
    )
    try:
        return client.request("GET", url, headers={**_AGENT, "Accept": accept})
    except http.NotFound as error:
        raise Invalid(f"{urlsplit(url).hostname} has no {asked}") from error
    except http.RateLimited as error:
        raise Invalid(f"{urlsplit(url).hostname} takes no more requests for now. Try again in an hour") from error
    except http.ResponseTooLarge as error:
        raise Invalid(f"{asked} is larger than {max_bytes // 1024**2} MB") from error
    except http.ProviderError as error:
        raise Invalid(f"{asked}: {error}") from error
    finally:
        client.close()


def _json(url: str, accept: str, asked: str) -> Any:
    try:
        return _request(url, accept, MAX_LIST_BYTES, asked).json()
    except http.ProviderError as error:
        raise Invalid(f"{asked}: {error}") from error


def read(url: str, asked: str, private_hosts: Collection[str] = ()) -> bytes:
    """What an address answers. Only ``private_hosts`` may be in a private network."""

    return _request(url, "*/*", MAX_LIST_BYTES, asked, private_hosts).body


# -- PyPI -----------------------------------------------------------------------


def pypi_files(package: str) -> list[dict[str, Any]]:
    """Every file PyPI has of a package: its name, address, hash and the Python it needs."""

    accept = "application/vnd.pypi.simple.v1+json"
    return _json(f"{PYPI}/simple/{canonicalize_name(package)}/", accept, f"package {package}")["files"]


def pypi_file(package: str, version: str, found: dict[str, Any]) -> RemoteFile | None:
    digest = str((found.get("hashes") or {}).get("sha256") or "")
    if not _SHA256.fullmatch(digest):
        return None
    return RemoteFile(canonicalize_name(package), version, found["filename"], found["url"], digest, found.get("size") or 0)


def version_of(filename: str) -> str:
    """The version in the name of a wheel or a source package, or nothing."""

    try:
        if filename.endswith(".whl"):
            return str(parse_wheel_filename(filename)[1])
        return str(parse_sdist_filename(filename)[1])
    except (InvalidWheelFilename, InvalidSdistFilename):
        return ""


def fits_python(asked: object, python: str) -> bool:
    """Whether a file's ``requires-python`` accepts ``python``."""

    try:
        return not asked or not python or SpecifierSet(str(asked)).contains(python, prereleases=True)
    except InvalidSpecifier:
        return True


def later(version: str, than: str) -> bool:
    """Whether a version is a newer one. Of tags that aren't versions, only that they differ is known."""

    try:
        return Version(version) > Version(than)
    except InvalidVersion:
        return version not in ("", than)


def pypi_releases(package: str, python: str = "") -> list[Release]:
    """The versions of a package, newest first. With ``python``, only those that work with it."""

    dates: dict[str, str] = {}
    for found in pypi_files(package):
        version = version_of(found["filename"])
        if version and not found.get("yanked") and fits_python(found.get("requires-python"), python):
            dates.setdefault(version, str(found.get("upload-time") or ""))
    ordered = sorted(dates, key=Version, reverse=True)[:MAX_VERSIONS]
    return [Release(version, dates[version], (), Version(version).is_prerelease) for version in ordered]


# -- GitHub ---------------------------------------------------------------------


def github_releases(repository: str) -> list[Release]:
    """The releases of a repository, newest first, with the files Prism can install."""

    address = f"https://api.github.com/repos/{repository}/releases?per_page={MAX_VERSIONS}"
    found = _json(address, "application/vnd.github+json", f"repository {repository}")
    return [_release(repository, one) for one in found if not one["draft"]]


def _release(repository: str, one: dict[str, Any]) -> Release:
    tag = str(one["tag_name"])
    version = _without_v(tag)
    name = repository.rpartition("/")[2]
    files = [
        RemoteFile(
            name,
            version,
            asset["name"],
            asset["browser_download_url"],
            str(asset.get("digest") or "").removeprefix("sha256:"),
            asset["size"],
        )
        for asset in one["assets"]
        if asset["name"].endswith((".whl", ".zip"))
    ]
    source = f"{GITHUB}/{repository}/archive/refs/tags/{quote(tag, safe='')}.zip"
    files.append(RemoteFile(name, version, f"{name}-{version}.zip", source, ""))
    return Release(version, str(one["published_at"] or ""), tuple(files), bool(one["prerelease"]))


def github_file(repository: str, version: str, filename: str) -> RemoteFile:
    """The file of a release to install. ``version`` empty is the newest, and can be the name of its tag."""

    releases, version = github_releases(repository), _without_v(version)
    wanted = [one for one in releases if (one.version == version if version else not one.prerelease)]
    if not wanted:
        raise Invalid(f"{repository} has no release {version}" if version else f"{repository} has no releases")
    files = wanted[0].files
    if filename:
        # The name has the version in it, more often than not.
        same = [one for one in files if _without_version(one) == _without_version(replace(one, filename=filename))]
        chosen = [one for one in files if one.filename == filename] or same
        if not chosen:
            raise Invalid(f"The release {wanted[0].version} has no file {filename}")
        return chosen[0]
    *assets, source = files
    wheels = [one for one in assets if one.filename.endswith(".whl")]
    if len(choice := wheels or assets) > 1:
        names = ", ".join(one.filename for one in choice)
        raise Invalid(
            f"The release {wanted[0].version} has several files. Choose one: {names}",
            code="choose_file",
            files=[one.filename for one in choice],
        )
    return choice[0] if choice else source


def _without_v(tag: str) -> str:
    return re.sub(r"^v(?=\d)", "", tag)


def _without_version(file: RemoteFile) -> str:
    return re.sub(r"\d+(\.\d+)*", "", file.filename)


# -- files ------------------------------------------------------------------------


class Downloads:
    """Files on disk by their hash. Counts them all, and stops above ``MAX_BYTES``."""

    def __init__(
        self, folder: Path, say: Callable[[str], None] = lambda line: None, private_hosts: Collection[str] = ()
    ) -> None:
        self._folder, self._say, self._left = folder, say, MAX_BYTES
        self._private_hosts = private_hosts
        folder.mkdir(parents=True, exist_ok=True)

    def path(self, file: RemoteFile) -> Path:
        return self._folder / file.sha256 / file.filename

    def get(self, file: RemoteFile) -> RemoteFile:
        """Download ``file`` unless it is here, and give it with its hash and size."""

        if file.sha256 and self.path(file).is_file():
            return replace(file, size=self.path(file).stat().st_size)
        if not re.fullmatch(r"[\w][\w .()+-]{0,199}", file.filename):
            raise Invalid(f"{file.filename!r} can't be a file name here")
        size = min(MAX_FILE_BYTES, max(self._left, 1))
        content = _request(file.url, "*/*", size, file.filename, self._private_hosts).body
        self._left -= len(content)
        digest = hashlib.sha256(content).hexdigest()
        if file.sha256 and digest != file.sha256:
            raise Invalid(f"{file.filename} isn't the announced file: its SHA-256 is {digest}, not {file.sha256}")
        found = replace(file, sha256=digest, size=len(content))
        target = self.path(found)
        target.parent.mkdir(exist_ok=True)
        target.write_bytes(content)
        self._say(f"{file.filename}  {len(content)} bytes  sha256:{digest}")
        return found
