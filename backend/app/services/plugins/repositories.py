"""Repositories of KiCad's Plugin and Content Manager: KiCad's own, and others in the same format.

A repository is a ``repository.json`` that names the list of its packages and
the hash of it. What Prism needs of the list is kept in the database, and read
again once a day. Only plugins are kept, not colour themes and libraries.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Collection, Mapping, Sequence
from pathlib import PurePosixPath
from typing import Any
from urllib.parse import unquote, urlsplit

from psycopg.types.json import Jsonb

from app.core.errors import Conflict, Invalid, NotFound
from app.services.plugins import online, store, tested, use
from app.services.plugins.online import RemoteFile
from app.services.workspace_connection import connect

STALE = "24 hours"
MAX_PLUGINS = 5000
_IDENTIFIER = re.compile(r"[A-Za-z0-9][A-Za-z0-9.-]{1,98}[A-Za-z0-9]")
_VERSION = re.compile(r"\d{1,4}(\.\d{1,6}){0,3}")
_COLUMNS = "id, name, url, checked_at, error, jsonb_array_length(plugins) AS plugins"


def listing() -> list[dict[str, Any]]:
    with connect() as conn:
        return conn.execute(f"SELECT {_COLUMNS} FROM ws_plugin_repositories ORDER BY id").fetchall()


def add(url: str, *, by: str) -> dict[str, Any]:
    name, digest, plugins = _read(url, "")
    with connect() as conn:
        added = conn.execute(
            f"""
            INSERT INTO ws_plugin_repositories (name, url, sha256, plugins, checked_at, added_by)
            VALUES (%s, %s, %s, %s, now(), %s) ON CONFLICT (url) DO NOTHING RETURNING {_COLUMNS}
            """,
            (name, url, digest, Jsonb(plugins), by),
        ).fetchone()
    if added is None:
        raise Conflict("That repository is already in the list", code="already_added")
    return added


def remove(repository: int) -> None:
    """Its installed plugins stay, without newer versions."""

    with connect() as conn:
        if not conn.execute("DELETE FROM ws_plugin_repositories WHERE id = %s", (repository,)).rowcount:
            raise NotFound("Repository not found")


def refresh(repository: int) -> dict[str, Any]:
    """Read the list again. When that fails the one from before stays, with the reason."""

    with connect() as conn:
        row = conn.execute("SELECT url, sha256 FROM ws_plugin_repositories WHERE id = %s", (repository,)).fetchone()
    if row is None:
        raise NotFound("Repository not found")
    try:
        name, digest, plugins = _read(row["url"], row["sha256"])
    except Invalid as error:
        change, values = "error = %s", (str(error),)
    else:
        change = "error = '', name = %s, sha256 = %s, plugins = COALESCE(%s, plugins)"
        values = (name, digest, None if plugins is None else Jsonb(plugins))
    with connect() as conn:
        after = conn.execute(
            f"UPDATE ws_plugin_repositories SET checked_at = now(), {change} WHERE id = %s RETURNING {_COLUMNS}",
            (*values, repository),
        ).fetchone()
    if after is None:
        raise NotFound("Repository not found")
    return after


def search(text: str = "", repository: int | None = None) -> list[dict[str, Any]]:
    """The plugins whose name, description, author or identifier has every word of ``text``."""

    _refresh_old()
    with connect() as conn:
        rows = conn.execute(
            "SELECT id, url, plugins FROM ws_plugin_repositories WHERE %s::int IS NULL OR id = %s ORDER BY id",
            (repository, repository),
        ).fetchall()
    kicad, words = use.server_kicad(), text.lower().split()
    found = []
    for row in rows:
        for plugin in row["plugins"]:
            about = " ".join(plugin[key] for key in ("name", "description", "author", "identifier")).lower()
            if all(word in about for word in words):
                best = _ordered(plugin["versions"], kicad)[0]
                found.append(
                    {
                        **{key: value for key, value in plugin.items() if key != "versions"},
                        "repository": row["id"],
                        "repository_url": row["url"],
                        "plugin": tested.installed_as(plugin["identifier"]),
                        "version": best["version"],
                        "problem": problem(best, kicad),
                        "tested": tested.of(plugin["identifier"]),
                    }
                )
    return sorted(found, key=lambda one: (not one["tested"], one["name"].lower(), one["identifier"], one["repository"]))


def releases(source: Mapping[str, Any]) -> list[dict[str, Any]]:
    """The versions of an installed plugin's package, newest first, and why one doesn't work here."""

    _refresh_old()
    kicad = use.server_kicad()
    versions = sorted(_package(source)["versions"], key=_age, reverse=True)
    return [{**one, "problem": problem(one, kicad)} for one in versions]


def name_of(source: Mapping[str, Any]) -> str:
    return _package(source)["name"]


def file_of(source: Mapping[str, Any], version: str) -> RemoteFile:
    """The file to install. ``version`` empty is the newest, one that says it works here if there is one."""

    package, kicad = _package(source), use.server_kicad()
    if version:
        chosen = next((one for one in package["versions"] if one["version"] == version), None)
        if chosen is None:
            raise Invalid(f"{package['name']} has no version {version} in its repository")
    else:
        chosen = _ordered(package["versions"], kicad)[0]
    name = PurePosixPath(unquote(urlsplit(chosen["url"]).path)).name
    if not name.endswith(".zip"):
        name = f"{store.slug(package['identifier'])}-{chosen['version']}.zip"
    return RemoteFile(package["identifier"], chosen["version"], name, chosen["url"], chosen["sha256"], chosen["size"])


def private_hosts(source: Mapping[str, Any]) -> Collection[str]:
    """A team's own repository can be in its network. Files elsewhere in that network can't."""

    return (urlsplit(source["repository"]).hostname or "",) if source["kind"] == "repository" else ()


# -- versions -------------------------------------------------------------------


def _works(version: Mapping[str, Any], kicad: str) -> bool:
    return use.fits(kicad, version["kicad"]) and (not version["platforms"] or "linux" in version["platforms"])


def problem(version: Mapping[str, Any], kicad: str) -> str:
    """What the version's author says it isn't for, or nothing. It is only shown: it can be installed anyway.

    The list also says how KiCad starts the plugin's button (``runtime``). That tells nothing about a command
    line, so it isn't used: Board2Pdf's button needs KiCad open, and its ``cli.py`` doesn't.
    """

    if version["platforms"] and "linux" not in version["platforms"]:
        return "Not for Linux, which this server uses"
    return "" if use.fits(kicad, version["kicad"]) else f"For {use.kicad_range(version['kicad'])}"


def _age(version: Mapping[str, Any]) -> tuple[Any, ...]:
    return version["epoch"], [int(part) for part in version["version"].split(".")]


def _ordered(versions: Sequence[dict[str, Any]], kicad: str) -> list[dict[str, Any]]:
    """The one to install first: it says it works here, it is stable, it is the newest."""

    return sorted(versions, key=lambda one: (_works(one, kicad), one["status"] == "stable", _age(one)), reverse=True)


# -- the list ---------------------------------------------------------------------


def _refresh_old() -> None:
    with connect() as conn:
        rows = conn.execute(
            "SELECT id FROM ws_plugin_repositories WHERE checked_at IS NULL OR checked_at < now() - %s::interval",
            (STALE,),
        ).fetchall()
    for row in rows:
        refresh(row["id"])


def _package(source: Mapping[str, Any]) -> dict[str, Any]:
    with connect() as conn:
        row = conn.execute(
            "SELECT plugins FROM ws_plugin_repositories WHERE url = %s", (source["repository"],)
        ).fetchone()
    if row is None:
        raise Invalid(f"The repository {source['repository']} isn't in the list anymore")
    found = next((one for one in row["plugins"] if one["identifier"] == source["identifier"]), None)
    if found is None:
        raise Invalid(f"The repository has no plugin {source['identifier']}")
    return found


def _read(url: str, known: str) -> tuple[str, str, list[dict[str, Any]] | None]:
    """The repository's name, and the hash and the plugins of its list. No plugins when the hash is ``known``."""

    host = (urlsplit(url).hostname or "",)
    try:
        about = json.loads(online.read(url, "the repository", host))
        name, listed = str(about["name"])[:200], about["packages"]
        address, announced = str(listed["url"]), str(listed.get("sha256") or "").lower()
        if not address.startswith("https://"):
            raise ValueError(address)
    except (KeyError, TypeError, ValueError, AttributeError, RecursionError) as error:
        raise Invalid(f"{url} isn't a repository of KiCad's Plugin and Content Manager") from error
    if announced and announced == known:
        return name, known, None
    content = online.read(address, "the list of packages", host)
    digest = hashlib.sha256(content).hexdigest()
    if announced and digest != announced:
        raise Invalid("The list of packages isn't the one the repository announces. Try again later")
    try:
        packages = json.loads(content)["packages"]
        plugins = [found for one in packages[:MAX_PLUGINS] if (found := _plugin(one))]
    except (KeyError, TypeError, ValueError, RecursionError) as error:
        raise Invalid("The repository's list of packages can't be read") from error
    return name, digest, plugins


def _plugin(package: Any) -> dict[str, Any] | None:
    """What Prism keeps of a package. None for one that isn't a plugin, or that breaks KiCad's format."""

    try:
        if package["type"] != "plugin" or not _IDENTIFIER.fullmatch(package["identifier"]):
            return None
        versions = [found for one in package["versions"] if (found := _version(one))]
        homepage = str((package.get("resources") or {}).get("homepage") or "")
        return {
            "identifier": package["identifier"],
            "name": str(package["name"])[:200],
            "description": str(package.get("description") or "")[:500],
            "author": str((package.get("author") or {}).get("name") or "")[:200],
            "license": str(package.get("license") or "")[:200],
            "homepage": homepage[:500] if homepage.startswith(("https://", "http://")) else "",
            "versions": versions,
        } if versions else None
    except (KeyError, TypeError, AttributeError):
        return None


def _version(one: Any) -> dict[str, Any] | None:
    digest, url = str(one.get("download_sha256") or "").lower(), str(one.get("download_url") or "")
    if not re.fullmatch(r"[0-9a-f]{64}", digest) or not url.startswith("https://") or not _VERSION.fullmatch(one["version"]):
        return None
    epoch, size = one.get("version_epoch"), one.get("download_size")
    return {
        "version": one["version"],
        "epoch": epoch if isinstance(epoch, int) else 0,
        "status": str(one.get("status") or "stable"),
        "kicad": [str(one.get("kicad_version") or ""), str(one.get("kicad_version_max") or "")],
        "platforms": [str(name) for name in one.get("platforms") or []],
        "url": url,
        "sha256": digest,
        "size": size if isinstance(size, int) else 0,
    }
