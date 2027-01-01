"""Workspace schema migration 153: plugins, which add commands to workflows.

- ``ws_plugins``: one row per plugin an administrator added. ``digest`` names
  the installed version in use, NULL until the first one is ready. ``starts``
  are commands the administrator named, for a package that declares none. A
  removed plugin keeps its row and versions: a release may name one.
- ``ws_plugin_versions``: each installed version. ``digest`` is the hash of the
  names, versions and SHA-256 of ``files``, which are the plugin and everything
  it needs. The installed files are on disk, under the same digest.
- ``ws_plugin_changes``: who did what and when.
"""

from __future__ import annotations

from typing import Any


def migrate(conn: Any) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS ws_plugins (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            source JSONB NOT NULL,
            digest TEXT,
            enabled BOOLEAN NOT NULL DEFAULT TRUE,
            pinned BOOLEAN NOT NULL DEFAULT FALSE,
            starts JSONB NOT NULL DEFAULT '{}',
            removed_at TIMESTAMPTZ,
            row_version INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS ws_plugin_versions (
            plugin_id TEXT NOT NULL REFERENCES ws_plugins(id) ON DELETE CASCADE,
            digest TEXT NOT NULL,
            version TEXT NOT NULL,
            files JSONB NOT NULL,
            commands JSONB NOT NULL,
            about JSONB NOT NULL,
            installed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            installed_by TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (plugin_id, digest)
        );
        CREATE TABLE IF NOT EXISTS ws_plugin_changes (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            plugin_id TEXT NOT NULL REFERENCES ws_plugins(id) ON DELETE CASCADE,
            change TEXT NOT NULL,
            version TEXT NOT NULL DEFAULT '',
            changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            changed_by TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS ws_plugin_changes_plugin ON ws_plugin_changes (plugin_id, id DESC);
        """
    )
