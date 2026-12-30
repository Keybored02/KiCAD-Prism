"""Workspace schema migration 154: the newest version of each plugin, as of its last daily check."""

from __future__ import annotations

from typing import Any


def migrate(conn: Any) -> None:
    conn.execute(
        """
        ALTER TABLE ws_plugins
            ADD COLUMN IF NOT EXISTS newest TEXT NOT NULL DEFAULT '',
            ADD COLUMN IF NOT EXISTS checked_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS check_error TEXT NOT NULL DEFAULT ''
        """
    )
