"""Workspace schema migration 152: workflows written in Prism.

- ``ws_workflows``: one row per workflow. ``builtin`` names one of Prism's three
  once a project has changed it. ``shared`` offers it to every project, so the
  row outlives the project it was written in. A removed one keeps its row.
- ``ws_workflow_versions``: every save, never changed afterwards. A NULL
  definition is a built-in one that went back to Prism's version. JSON, not
  JSONB, which would sort the options.
- ``ws_workflow_settings``: what one project chose for a workflow it can see.
- ``ws_workflow_files``: uploaded files, kept once by content. They are small,
  and here they are saved and backed up with the versions that name them.
"""

from __future__ import annotations

from typing import Any


def migrate(conn: Any) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS ws_workflows (
            id TEXT PRIMARY KEY,
            project_id TEXT REFERENCES ws_projects(id) ON DELETE SET NULL,
            builtin TEXT CHECK (builtin IN ('design', 'manufacturing', 'render')),
            name TEXT NOT NULL,
            version INTEGER NOT NULL,
            shared BOOLEAN NOT NULL DEFAULT FALSE,
            removed_at TIMESTAMPTZ,
            CHECK (builtin IS NULL OR NOT shared)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS ws_workflows_builtin
            ON ws_workflows (project_id, builtin) WHERE builtin IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS ws_workflows_name
            ON ws_workflows (project_id, lower(name)) WHERE builtin IS NULL AND removed_at IS NULL;
        CREATE INDEX IF NOT EXISTS ws_workflows_shared ON ws_workflows (id) WHERE shared AND removed_at IS NULL;
        CREATE TABLE IF NOT EXISTS ws_workflow_versions (
            workflow_id TEXT NOT NULL REFERENCES ws_workflows(id) ON DELETE CASCADE,
            version INTEGER NOT NULL,
            definition JSON,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            created_by TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (workflow_id, version)
        );
        CREATE TABLE IF NOT EXISTS ws_workflow_settings (
            project_id TEXT NOT NULL REFERENCES ws_projects(id) ON DELETE CASCADE,
            workflow TEXT NOT NULL,
            settings JSONB NOT NULL,
            row_version INTEGER NOT NULL DEFAULT 1,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_by TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (project_id, workflow)
        );
        CREATE TABLE IF NOT EXISTS ws_workflow_files (
            sha256 TEXT PRIMARY KEY,
            content BYTEA NOT NULL,
            uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        """
    )
