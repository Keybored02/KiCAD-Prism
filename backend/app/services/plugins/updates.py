"""Looking once a day for newer versions of the installed plugins.

Only the list of versions is read. Nothing is downloaded or installed: an
administrator does that. A pinned plugin and one that was uploaded are not
looked for.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import Any

from app.core.errors import Invalid
from app.services.plugins import online, repositories, store
from app.services.workspace_connection import connect

logger = logging.getLogger(__name__)

EVERY = "1 day"


def check(*, now: bool = False) -> int:
    """Look for newer versions of the plugins that are due, or of all with ``now``. Returns how many it looked for.

    A plugin is taken in the database first, so two workers never look for the same one.
    """

    with connect() as conn:
        due = conn.execute(
            """
            UPDATE ws_plugins SET checked_at = now() WHERE id IN (
                SELECT id FROM ws_plugins
                 WHERE removed_at IS NULL AND digest IS NOT NULL AND NOT pinned AND source->>'kind' <> 'upload'
                   AND (%s OR checked_at IS NULL OR checked_at < now() - %s::interval)
                   FOR UPDATE SKIP LOCKED
            ) RETURNING id, source, digest
            """,
            (now, EVERY),
        ).fetchall()
    if now:
        _read_repositories({plugin["source"].get("repository") for plugin in due if plugin["source"]["kind"] == "repository"})
    for plugin in due:
        newest, error = "", ""
        try:
            newest = _newest(plugin)
        except Invalid as problem:
            error = str(problem)
        except Exception:
            logger.exception("Could not look for a newer version of the plugin %s", plugin["id"])
            error = "The list of versions can't be read"
        # The version found before stays when the source doesn't answer.
        with connect() as conn:
            conn.execute(
                "UPDATE ws_plugins SET newest = CASE WHEN %s = '' THEN %s ELSE newest END, check_error = %s WHERE id = %s",
                (error, newest, error, plugin["id"]),
            )
    return len(due)


def _newest(plugin: Mapping[str, Any]) -> str:
    """The newest stable version that can be installed here, or nothing."""

    source = plugin["source"]
    if source["kind"] == "repository":
        listed = repositories.releases(source)
        return next((one["version"] for one in listed if one["status"] == "stable" and not one["problem"]), "")
    if source["kind"] == "github":
        found = online.github_releases(source["repository"])
    else:
        installed = store.version(plugin["id"], plugin["digest"])
        found = online.pypi_releases(source["package"], installed["about"].get("python", "") if installed else "")
    return next((one.version for one in found if not one.prerelease), "")


def _read_repositories(used: set[str]) -> None:
    for repository in repositories.listing():
        if repository["url"] in used:
            repositories.refresh(repository["id"])
