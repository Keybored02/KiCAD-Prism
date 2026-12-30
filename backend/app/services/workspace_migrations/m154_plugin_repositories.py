"""Workspace schema migration 154: the repositories that plugins come from.

One row per repository in the format of KiCad's Plugin and Content Manager,
with what Prism keeps of its list. KiCad's own is there from the start; it is
read the first time someone looks for a plugin.
"""

from __future__ import annotations

from typing import Any

KICAD = ("KiCad official repository", "https://repository.kicad.org/repository.json")


def migrate(conn: Any) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS ws_plugin_repositories (
            id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            name TEXT NOT NULL,
            url TEXT NOT NULL UNIQUE,
            sha256 TEXT NOT NULL DEFAULT '',
            plugins JSONB NOT NULL DEFAULT '[]',
            checked_at TIMESTAMPTZ,
            error TEXT NOT NULL DEFAULT '',
            added_by TEXT NOT NULL DEFAULT ''
        )
        """
    )
    conn.execute("INSERT INTO ws_plugin_repositories (name, url) VALUES (%s, %s) ON CONFLICT (url) DO NOTHING", KICAD)
