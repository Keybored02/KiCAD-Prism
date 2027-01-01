"""Plugins in the database, and their installed files on disk.

A plugin only adds commands to workflows. The one of a version is a tar with
its Python packages, under ``.kicad-prism/plugins/<plugin>/<digest>.tar``. A
version is never changed: installing it again checks the same hashes.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

from psycopg.types.json import Jsonb

from app.core import preconditions
from app.core.config import settings
from app.core.errors import Conflict, Invalid, NotFound, StaleVersion
from app.services.plugins import online
from app.services.workspace_connection import connect

ETAG_KIND = "plugin"
INSTALL = "plugin_install"
MAX_CHANGES = 50
#: What a command can be called. It is also the name of a file.
_COMMAND = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.+-]{0,63}")
_START = re.compile(r"(?!/)(?!.*(^|/)\.\.?(/|$))[\w .()+/-]{1,300}")
#: Commands of the output runner that a plugin can't take the place of.
RESERVED = frozenset({"kicad-cli", "python", "python3", "sh", "bash", "env"})

_SELECT = """
    SELECT p.*, v.version, v.commands, v.about, v.installed_at, v.installed_by
      FROM ws_plugins p LEFT JOIN ws_plugin_versions v ON v.plugin_id = p.id AND v.digest = p.digest
"""


def folder() -> Path:
    return Path(settings.KICAD_PROJECTS_ROOT).expanduser() / ".kicad-prism" / "plugins"


def installed_file(plugin: str, digest: str) -> Path:
    return folder() / plugin / f"{digest}.tar"


def upload_file(sha256: str) -> Path:
    return folder() / "uploads" / sha256


def slug(name: str) -> str:
    """A plugin's id: it is part of addresses and names a folder of the runner."""

    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:64].strip("-")


def digest_of(files: Iterable[Mapping[str, Any]], python: str) -> str:
    facts = sorted([file["role"], file["name"], file["version"], file["sha256"]] for file in files)
    return hashlib.sha256(json.dumps([python, facts]).encode()).hexdigest()


# -- read -----------------------------------------------------------------------


def listing() -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute(f"{_SELECT} WHERE p.removed_at IS NULL ORDER BY lower(p.name), p.id").fetchall()
        jobs = _last_installs(conn)
    return [_view(row, jobs.get(row["id"])) for row in rows]


def get(plugin: str) -> dict[str, Any]:
    with connect() as conn:
        row = conn.execute(f"{_SELECT} WHERE p.id = %s AND p.removed_at IS NULL", (plugin,)).fetchone()
        if row is None:
            raise NotFound("Plugin not found")
        return _view(row, _last_installs(conn).get(plugin))


def versions(plugin: str) -> list[dict[str, Any]]:
    """The installed versions, the last installed first."""

    with connect() as conn:
        rows = conn.execute(
            "SELECT * FROM ws_plugin_versions WHERE plugin_id = %s ORDER BY installed_at DESC", (plugin,)
        ).fetchall()
    return [{**row, "ready": installed_file(plugin, row["digest"]).is_file()} for row in rows]


def changes(plugin: str) -> list[dict[str, Any]]:
    with connect() as conn:
        return conn.execute(
            "SELECT change, version, changed_at, changed_by FROM ws_plugin_changes"
            " WHERE plugin_id = %s ORDER BY id DESC LIMIT %s",
            (plugin, MAX_CHANGES),
        ).fetchall()


def in_use() -> list[dict[str, Any]]:
    """The version of each plugin that workflows get, with all its commands."""

    with connect() as conn:
        rows = conn.execute(
            f"{_SELECT} WHERE p.removed_at IS NULL AND p.enabled AND p.digest IS NOT NULL ORDER BY p.id"
        ).fetchall()
    return [
        {"id": row["id"], "name": row["name"], "version": row["version"], "digest": row["digest"], "commands": _all(row)}
        for row in rows
    ]


def kept_files() -> list[Path]:
    """The installed versions and the uploaded files that are on this server."""

    return [path for path in folder().glob("*/*") if path.is_file()]


def version(plugin: str, digest: str) -> dict[str, Any] | None:
    """An installed version by its digest, also of a plugin that was removed."""

    with connect() as conn:
        return conn.execute(
            "SELECT * FROM ws_plugin_versions WHERE plugin_id = %s AND digest = %s", (plugin, digest)
        ).fetchone()


# -- write ------------------------------------------------------------------------


def add(plugin: str, name: str, source: Mapping[str, Any], *, by: str, starts: Mapping[str, str] | None = None) -> None:
    """Make room for a plugin that is about to be installed. One that was removed comes back.

    ``starts`` names its commands, when Prism knows them. An administrator can change them.
    """

    if not plugin:
        raise Invalid("The plugin has no name")
    with connect() as conn:
        added = conn.execute(
            """
            INSERT INTO ws_plugins AS p (id, name, source, starts) VALUES (%s, %s, %s, %s)
            ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, source = EXCLUDED.source, removed_at = NULL,
                   starts = CASE WHEN EXCLUDED.starts = '{}' THEN p.starts ELSE EXCLUDED.starts END,
                   enabled = TRUE, digest = NULL, pinned = FALSE, row_version = p.row_version + 1,
                   newest = '', checked_at = NULL, check_error = ''
             WHERE p.removed_at IS NOT NULL
            RETURNING id
            """,
            (plugin, name, Jsonb(dict(source)), Jsonb(dict(starts or {}))),
        ).fetchone()
        if added is None:
            raise Conflict(f"{name} is already in the list", code="already_added", plugin=plugin)
        _record(conn, plugin, "Added", "", by)


def publish(
    plugin: str,
    *,
    digest: str,
    version: str,
    files: list[dict[str, Any]],
    commands: Mapping[str, str],
    about: Mapping[str, Any],
    by: str,
) -> None:
    """Put an installed version in use."""

    with connect() as conn:
        row = conn.execute(f"{_SELECT} WHERE p.id = %s AND p.removed_at IS NULL FOR UPDATE OF p", (plugin,)).fetchone()
        if row is None:
            raise Conflict("The plugin was removed while it was being installed")
        if row["enabled"]:
            _require_free(conn, plugin, {**commands, **row["starts"]})
        conn.execute(
            """
            INSERT INTO ws_plugin_versions (plugin_id, digest, version, files, commands, about, installed_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (plugin_id, digest) DO UPDATE SET installed_at = now(), installed_by = EXCLUDED.installed_by,
                   commands = EXCLUDED.commands, about = EXCLUDED.about
            """,
            (plugin, digest, version, Jsonb(files), Jsonb(dict(commands)), Jsonb(dict(about)), by),
        )
        conn.execute(
            "UPDATE ws_plugins SET digest = %s, name = %s, row_version = row_version + 1 WHERE id = %s",
            (digest, about.get("title") or row["name"], plugin),
        )
        _record(conn, plugin, "Installed", version, by)


def use(plugin: str, digest: str, *, expected: int | None, by: str) -> None:
    """Go to another installed version."""

    with connect() as conn:
        row = _locked(conn, plugin, expected)
        chosen = conn.execute(
            "SELECT version, commands FROM ws_plugin_versions WHERE plugin_id = %s AND digest = %s", (plugin, digest)
        ).fetchone()
        if chosen is None or not installed_file(plugin, digest).is_file():
            raise Conflict("That version isn't on the server. Install it again")
        if row["enabled"]:
            _require_free(conn, plugin, {**chosen["commands"], **row["starts"]})
        conn.execute("UPDATE ws_plugins SET digest = %s, row_version = row_version + 1 WHERE id = %s", (digest, plugin))
        _record(conn, plugin, "Now uses", chosen["version"], by)


def update(plugin: str, fields: Mapping[str, Any], *, expected: int | None, by: str) -> None:
    """Turn it on or off, pin its version, or name the commands of a package that declares none."""

    with connect() as conn:
        row = _locked(conn, plugin, expected)
        new = {key: fields.get(key, row[key]) for key in ("enabled", "pinned", "starts")}
        if "starts" in fields:
            _check_starts(new["starts"])
        if new["enabled"]:
            _require_free(conn, plugin, {**(row["commands"] or {}), **new["starts"]})
        conn.execute(
            "UPDATE ws_plugins SET enabled = %s, pinned = %s, starts = %s, row_version = row_version + 1 WHERE id = %s",
            (new["enabled"], new["pinned"], Jsonb(new["starts"]), plugin),
        )
        said = {
            "enabled": "Turned on" if new["enabled"] else "Turned off",
            "pinned": "Pinned" if new["pinned"] else "Unpinned",
            "starts": f"Commands set: {', '.join(new['starts']) or 'none'}",
        }
        for key, text in said.items():
            if new[key] != row[key]:
                _record(conn, plugin, text, row["version"] or "", by)


def remove(plugin: str, *, expected: int | None, by: str) -> None:
    """Take its commands away. The installed versions stay: a release may need one."""

    with connect() as conn:
        row = _locked(conn, plugin, expected)
        conn.execute("UPDATE ws_plugins SET removed_at = now(), row_version = row_version + 1 WHERE id = %s", (plugin,))
        _record(conn, plugin, "Removed", row["version"] or "", by)


# -- helpers ------------------------------------------------------------------------


def is_command(name: str, target: str) -> bool:
    """Whether a package may declare this command: a plain name and ``module:function``."""

    return bool(_COMMAND.fullmatch(name) and re.fullmatch(r"\w+(\.\w+)*:\w+(\.\w+)*", target))


def _all(row: Mapping[str, Any]) -> dict[str, str]:
    return {**(row["commands"] or {}), **row["starts"]}


def _view(row: Mapping[str, Any], job: Mapping[str, Any] | None) -> dict[str, Any]:
    about = row["about"] or {}
    return {
        **{key: row[key] for key in ("id", "name", "enabled", "pinned", "starts", "digest", "installed_by")},
        # Each version has its own file, when it was uploaded, and its own extra packages.
        "source": about["source"] if about else row["source"],
        "version": row["version"] or "",
        "installed_at": row["installed_at"],
        "commands": sorted(_all(row)),
        "about": about,
        "update": row["newest"] if row["version"] and not row["pinned"] and online.later(row["newest"], row["version"]) else "",
        "checked_at": row["checked_at"],
        "check_error": "" if row["pinned"] else row["check_error"],
        "ready": bool(row["digest"]) and installed_file(row["id"], row["digest"]).is_file(),
        "job": dict(job) if job else None,
        "etag": preconditions.etag(ETAG_KIND, row["id"], row["row_version"]),
    }


def _last_installs(conn: Any) -> dict[str, dict[str, Any]]:
    """The newest installation of each plugin, running or ended."""

    rows = conn.execute(
        """
        SELECT DISTINCT ON (payload->>'plugin') payload->>'plugin' AS plugin, id AS job_id, status, message,
               error_message AS error, percent
          FROM ws_jobs WHERE kind = %s ORDER BY payload->>'plugin', created_at DESC, id
        """,
        (INSTALL,),
    ).fetchall()
    return {row.pop("plugin"): row for row in map(dict, rows)}


def _locked(conn: Any, plugin: str, expected: int | None) -> dict[str, Any]:
    row = conn.execute(f"{_SELECT} WHERE p.id = %s AND p.removed_at IS NULL FOR UPDATE OF p", (plugin,)).fetchone()
    if row is None:
        raise NotFound("Plugin not found")
    if row["row_version"] != expected:
        etag = preconditions.etag(ETAG_KIND, plugin, row["row_version"])
        raise StaleVersion("The plugin changed; reload it", headers={"ETag": etag})
    return row


def _check_starts(starts: Mapping[str, str]) -> None:
    for name, file in starts.items():
        if not _COMMAND.fullmatch(name):
            raise Invalid(f"{name!r} can't be a command: use letters, digits and _ . + -")
        if not _START.fullmatch(file):
            raise Invalid(f"{file!r} isn't a file of the plugin")


def _require_free(conn: Any, plugin: str, commands: Mapping[str, str]) -> None:
    """Two plugins in use can't have the same command."""

    if taken := RESERVED & set(commands):
        raise Conflict(f"A plugin can't have the command {min(taken)}")
    conn.execute("SELECT pg_advisory_xact_lock(hashtext('ws_plugins commands'))")
    for row in conn.execute(f"{_SELECT} WHERE p.id <> %s AND p.enabled AND p.removed_at IS NULL", (plugin,)).fetchall():
        if both := set(commands) & set(_all(row)):
            raise Conflict(f"{row['name']} already has the command {min(both)}. Turn it off first", code="command_taken")


def _record(conn: Any, plugin: str, change: str, version: str, by: str) -> None:
    conn.execute(
        "INSERT INTO ws_plugin_changes (plugin_id, change, version, changed_by) VALUES (%s, %s, %s, %s)",
        (plugin, change, version, by),
    )
