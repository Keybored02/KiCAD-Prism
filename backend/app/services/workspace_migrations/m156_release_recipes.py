"""Workspace schema migration 156: what a project's releases are made of.

``ws_release_recipes`` has one row per project, once someone saved it. Until
then every release uses Prism's defaults. ``version`` counts the saves, and a
build names the one it was asked with. The layer stackup is a PDF of a few
megabytes, so it has a column of its own.
"""

from __future__ import annotations

from typing import Any


def migrate(conn: Any) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS ws_release_recipes (
            project_id TEXT PRIMARY KEY REFERENCES ws_projects(id) ON DELETE CASCADE,
            recipe JSONB NOT NULL,
            stackup_pdf BYTEA,
            version INTEGER NOT NULL DEFAULT 1,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_by TEXT NOT NULL DEFAULT ''
        )
        """
    )
