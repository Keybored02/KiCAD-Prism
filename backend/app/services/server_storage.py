"""What releases, workflow runs and plugins take on this server, and what is old enough to delete.

Nothing here is deleted until an administrator says after how many days. Then
the daily maintenance deletes:

- the files of old release builds. Never those of a build that is published,
  signed off or the latest that succeeded in its project. The build stays in the
  history, and its artifact rows stay as ``removed``;
- plugin versions that nothing uses. The one in use stays, with the one
  installed before it, to go back to;
- files uploaded for workflows that have since been removed.

A plugin version or a file that a build used stays as long as that build has its
files.
"""

from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import Any

from psycopg.types.json import Jsonb

from app.services import derived_assets
from app.services.plugins import store as plugins
from app.services.release_studio_service import append_audit_event
from app.services.workflows.jobs import RUN
from app.services.workspace_connection import connect

logger = logging.getLogger(__name__)

SETTING_KEY = "storage_delete_after_days"

#: Whose files can go. ``last_accessed_at`` changes when a new build makes the same file again.
_OLD_BUILDS = """
WITH latest AS (
    SELECT DISTINCT ON (c.project_id) b.id
      FROM ws_release_builds b JOIN ws_release_candidates c ON c.id = b.candidate_id
     WHERE b.status = 'succeeded'
     ORDER BY c.project_id, b.completed_at DESC NULLS LAST, b.attempt DESC
), kept AS (
    SELECT b.id, b.dossier_artifact_id, b.evidence_artifact_id
      FROM ws_release_builds b
     WHERE b.status NOT IN ('succeeded', 'failed', 'cancelled')
        OR COALESCE(b.completed_at, b.created_at) >= now() - make_interval(days => %(days)s)
        OR b.id IN (SELECT id FROM latest)
        OR EXISTS (SELECT 1 FROM ws_release_publish_records p WHERE p.build_id = b.id)
        OR EXISTS (SELECT 1 FROM ws_release_records r WHERE r.build_id = b.id)
        OR EXISTS (
           SELECT 1 FROM ws_release_review_decisions d
            WHERE d.build_id = b.id AND d.decision = 'approved' AND NOT EXISTS (
                  SELECT 1 FROM ws_release_review_decisions later
                   WHERE later.build_id = d.build_id AND later.slot = d.slot AND later.created_at > d.created_at))
), old AS (
    SELECT b.id AS build, a.id AS artifact, a.digest, a.size_bytes
      FROM ws_release_builds b JOIN ws_artifacts a ON a.id IN (b.dossier_artifact_id, b.evidence_artifact_id)
     WHERE a.readiness <> 'removed' AND a.last_accessed_at < now() - make_interval(days => %(days)s)
       AND NOT EXISTS (
           SELECT 1 FROM kept k WHERE k.id = b.id OR a.id IN (k.dossier_artifact_id, k.evidence_artifact_id))
)
"""

#: What the workflows of the builds that have their files chose. Also those of one that is running.
_USED_BY_BUILDS = """
WITH used AS (
    SELECT chosen.value AS chosen
      FROM ws_release_candidates c
      CROSS JOIN LATERAL jsonb_path_query(c.configuration_document, '$.workflows.chosen[*]') AS chosen(value)
     WHERE EXISTS (
           SELECT 1 FROM ws_release_builds b LEFT JOIN ws_artifacts a ON a.id = b.dossier_artifact_id
            WHERE b.candidate_id = c.id AND (b.status = 'running' OR a.readiness <> 'removed'))
)
"""

_OLD_FILES = f"""
{_USED_BY_BUILDS}, old AS (
    SELECT f.sha256, octet_length(f.content) AS size
      FROM ws_workflow_files f
     WHERE f.uploaded_at < now() - make_interval(days => %(days)s)
       AND NOT EXISTS (
           SELECT 1 FROM ws_workflow_versions v JOIN ws_workflows w ON w.id = v.workflow_id
            WHERE (w.removed_at IS NULL OR w.removed_at >= now() - make_interval(days => %(days)s))
              AND (v.definition->'files')::jsonb @> jsonb_build_array(jsonb_build_object('sha256', f.sha256)))
       AND NOT EXISTS (
           SELECT 1 FROM used
            WHERE used.chosen->'definition'->'files' @> jsonb_build_array(jsonb_build_object('sha256', f.sha256)))
)
"""


# -- the setting ------------------------------------------------------------------


def delete_after_days() -> int | None:
    """None: nothing is deleted."""

    with connect() as conn:
        row = conn.execute("SELECT value FROM ws_ops_settings WHERE key = %s", (SETTING_KEY,)).fetchone()
    return row["value"] if row else None


def set_delete_after_days(days: int | None, *, by: str) -> None:
    with connect() as conn:
        conn.execute(
            """
            INSERT INTO ws_ops_settings (key, value, updated_by) VALUES (%s, %s, %s)
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()
            """,
            (SETTING_KEY, Jsonb(days), by),
        )


# -- how much ---------------------------------------------------------------------


def used() -> dict[str, dict[str, int]]:
    with connect() as conn:
        builds = conn.execute(
            """
            WITH files AS (
                SELECT b.id AS build, a.digest, a.size_bytes
                  FROM ws_release_builds b JOIN ws_artifacts a ON a.id IN (b.dossier_artifact_id, b.evidence_artifact_id)
                 WHERE a.readiness <> 'removed'
            )
            SELECT (SELECT count(DISTINCT build) FROM files) AS count,
                   (SELECT COALESCE(sum(size_bytes), 0) FROM (SELECT DISTINCT digest, size_bytes FROM files) one)::bigint AS bytes
            """
        ).fetchone()
        runs = conn.execute(
            "SELECT count(*) AS count, COALESCE(sum(size_bytes), 0)::bigint AS bytes FROM ws_artifacts"
            " WHERE kind = %s AND invalidated_at IS NULL",
            (RUN,),
        ).fetchone()
        files = conn.execute(
            "SELECT count(*) AS count, COALESCE(sum(octet_length(content)), 0)::bigint AS bytes FROM ws_workflow_files"
        ).fetchone()
    return {"builds": builds, "runs": runs, "plugins": _size(plugins.kept_files()), "files": files}


def old(days: int) -> dict[str, dict[str, int]]:
    """What is deleted if it's done now."""

    with connect() as conn:
        builds = conn.execute(
            f"""
            {_OLD_BUILDS}
            SELECT (SELECT count(DISTINCT build) FROM old) AS count,
                   (SELECT COALESCE(sum(size_bytes), 0) FROM (SELECT DISTINCT digest, size_bytes FROM old) one)::bigint AS bytes
            """,
            {"days": days},
        ).fetchone()
        files = conn.execute(
            f"{_OLD_FILES} SELECT count(*) AS count, COALESCE(sum(size), 0)::bigint AS bytes FROM old", {"days": days}
        ).fetchone()
        unused = _unused_plugin_files(conn, days)
    return {"builds": builds, "plugins": _size(unused), "files": files}


def _size(paths: list[Path]) -> dict[str, int]:
    return {"count": len(paths), "bytes": sum(path.stat().st_size for path in paths)}


# -- delete -----------------------------------------------------------------------


def delete_old_files() -> dict[str, int]:
    """For the daily maintenance, before it collects the objects that no row names anymore."""

    days = delete_after_days()
    if days is None:
        return {}
    # Builds first: what only they used can go too.
    deleted = {
        "release_builds_emptied": _empty_builds(days),
        "plugin_files_deleted": _delete_plugin_files(days),
        "workflow_files_deleted": _delete_workflow_files(days),
    }
    logger.info("Files older than %s days: %s", days, deleted)
    return deleted


def _empty_builds(days: int) -> int:
    with connect() as conn:
        # A sign-off or a publish that is being recorded is seen, and the next one waits.
        conn.execute("LOCK TABLE ws_release_review_decisions, ws_release_publish_records IN SHARE MODE")
        emptied = conn.execute(
            f"""
            {_OLD_BUILDS}, removed AS (
                UPDATE ws_artifacts a SET readiness = 'removed', invalidated_at = now()
                 WHERE a.id IN (SELECT artifact FROM old) AND a.last_accessed_at < now() - make_interval(days => %(days)s)
                RETURNING a.id
            )
            SELECT DISTINCT b.id, c.project_id, c.config_key
              FROM old JOIN removed ON removed.id = old.artifact
              JOIN ws_release_builds b ON b.id = old.build JOIN ws_release_candidates c ON c.id = b.candidate_id
             ORDER BY c.project_id, c.config_key, b.id
            """,
            {"days": days},
        ).fetchall()
        for build in emptied:
            append_audit_event(
                conn,
                project_id=build["project_id"],
                config_key=build["config_key"],
                event_type="build.files_removed",
                actor="",
                subject_kind="build",
                subject_id=build["id"],
                details={"after_days": days},
            )
    for build in emptied:
        derived_assets.discard_release_members(build["project_id"], build["id"])
    return len(emptied)


def _unused_plugin_files(conn: Any, days: int) -> list[Path]:
    """Locks the plugins, so that nobody goes back to a version while its file is deleted."""

    rows = conn.execute("SELECT * FROM ws_plugins ORDER BY id FOR UPDATE").fetchall()
    versions = conn.execute(
        f"""
        {_USED_BY_BUILDS}
        SELECT v.plugin_id, v.digest, v.files, EXISTS (
               SELECT 1 FROM used WHERE used.chosen->'plugins' @> jsonb_build_array(
                      jsonb_build_object('id', v.plugin_id, 'digest', v.digest))) AS in_a_build,
               w.removed_at < now() - make_interval(days => %(days)s) AS gone
          FROM ws_plugin_versions v JOIN ws_plugins w ON w.id = v.plugin_id
         ORDER BY v.installed_at DESC
        """,
        {"days": days},
    ).fetchall()
    needed = {plugins.upload_file(row["source"]["sha256"]) for row in rows if row["source"]["kind"] == "upload" and not row["removed_at"]}
    current = {row["id"]: row["digest"] for row in rows}
    before: set[str] = set()
    for version in versions:
        plugin, digest = version["plugin_id"], version["digest"]
        stays = version["in_a_build"] or (not version["gone"] and digest == current[plugin])
        if not stays and not version["gone"] and plugin not in before:
            before.add(plugin)
            stays = True
        if stays:
            needed.add(plugins.installed_file(plugin, digest))
            needed |= {plugins.upload_file(file["sha256"]) for file in version["files"]}
    cutoff = time.time() - days * 86400
    return [path for path in plugins.kept_files() if path not in needed and path.stat().st_mtime < cutoff]


def _delete_plugin_files(days: int) -> int:
    with connect() as conn:
        unused = _unused_plugin_files(conn, days)
        for path in unused:
            path.unlink(missing_ok=True)
    return len(unused)


def _delete_workflow_files(days: int) -> int:
    with connect() as conn:
        return conn.execute(
            f"{_OLD_FILES} DELETE FROM ws_workflow_files WHERE sha256 IN (SELECT sha256 FROM old)", {"days": days}
        ).rowcount
