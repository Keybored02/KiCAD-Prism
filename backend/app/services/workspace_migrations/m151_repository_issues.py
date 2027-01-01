"""Workspace schema migration 151: repository_issues.

The open issues of a repository that a project shows in Review, and the
project's option to show them, off for every project.
"""

from __future__ import annotations

from typing import Any


def migrate(conn: Any) -> None:
    conn.execute(
        """
        ALTER TABLE project_trackers
            ADD COLUMN IF NOT EXISTS review_issues TEXT NOT NULL DEFAULT 'off'
                CHECK (review_issues IN ('off', 'all', 'label')),
            ADD COLUMN IF NOT EXISTS review_issues_label TEXT NOT NULL DEFAULT '';

        CREATE TABLE IF NOT EXISTS repository_issue_lists (
            connector_id TEXT NOT NULL REFERENCES tracker_connectors(id) ON DELETE CASCADE,
            remote_container_id TEXT NOT NULL,
            read_at TIMESTAMPTZ,
            -- When to read the list again; NULL while nothing changed.
            read_after TIMESTAMPTZ DEFAULT NOW(),
            truncated BOOLEAN NOT NULL DEFAULT FALSE,
            last_error JSONB,
            PRIMARY KEY (connector_id, remote_container_id)
        );

        CREATE TABLE IF NOT EXISTS repository_issues (
            connector_id TEXT NOT NULL,
            remote_container_id TEXT NOT NULL,
            external_id TEXT NOT NULL,
            number BIGINT,
            url TEXT NOT NULL,
            title TEXT NOT NULL,
            labels JSONB NOT NULL DEFAULT '[]'::jsonb,
            assignees JSONB NOT NULL DEFAULT '[]'::jsonb,
            author TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ,
            updated_at TIMESTAMPTZ,
            PRIMARY KEY (connector_id, remote_container_id, external_id),
            FOREIGN KEY (connector_id, remote_container_id)
                REFERENCES repository_issue_lists(connector_id, remote_container_id) ON DELETE CASCADE
        );
        """,
        prepare=False,
    )
