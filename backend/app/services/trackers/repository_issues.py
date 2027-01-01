"""The open issues of a project's repository, kept for Review (CONTRACTS D10).

A project asks for them with its ``review_issues`` option, off by default. One
list is kept per ``(connector_id, remote_container_id)``, shared by the projects
that ask for it, and removed with its issues when none does. The list is read
whole each time and replaces the last one, so an issue that was closed, moved,
deleted or lost its label goes with no rule of its own.
"""

from __future__ import annotations

import json
from typing import Any, Mapping, Optional

from app.services.trackers._shared import qual_checked
from app.services.trackers.contracts import Destination, RemoteIssue
from app.services.trackers.errors import ProviderError
from app.services.trackers.poller import retry_seconds
from app.services.trackers.providers import effective_provider

MODES = ("off", "all", "label")
#: The newest are kept. A longer list is marked ``truncated``.
MAX_ISSUES = 1000
#: GitHub lists pull requests among the issues, so a page may hold few of them.
MAX_PAGES = 30


def normalize_option(option: Mapping[str, Any]) -> tuple[str, str]:
    """``(mode, label)`` of a request, the label empty unless the mode uses it."""

    mode = str(option.get("mode") or "off")
    if mode not in MODES:
        raise ValueError(f"reviewIssues.mode must be one of: {', '.join(MODES)}")
    if mode != "label":
        return mode, ""
    label = str(option.get("label") or "").strip()
    if not label:
        raise ValueError("reviewIssues.label is required")
    return mode, label


def set_option(conn: Any, project_id: str, mode: str, label: str) -> None:
    """Save the project's option, and read its list again if what it asks for changed."""

    changed = conn.execute(
        """
        UPDATE project_trackers SET review_issues = %s, review_issues_label = %s
        WHERE project_id = %s AND (review_issues, review_issues_label) IS DISTINCT FROM (%s, %s)
        RETURNING connector_id, remote_container_id
        """,
        (mode, label, project_id, mode, label),
    ).fetchone()
    if changed:
        conn.execute(
            """
            UPDATE repository_issue_lists SET read_after = NOW()
            WHERE connector_id = %s AND remote_container_id = %s
            """,
            (changed["connector_id"], changed["remote_container_id"]),
        )


def reconcile_lists(conn: Any) -> None:
    """Start the lists that projects ask for, and drop the ones none asks for."""

    conn.execute(
        """
        DELETE FROM repository_issue_lists l
        WHERE NOT EXISTS (
            SELECT 1 FROM project_trackers p
            WHERE p.connector_id = l.connector_id
              AND p.remote_container_id = l.remote_container_id
              AND p.review_issues <> 'off'
        )
        """
    )
    # A container without its immutable id yet cannot be read.
    conn.execute(
        """
        INSERT INTO repository_issue_lists (connector_id, remote_container_id)
        SELECT DISTINCT connector_id, remote_container_id FROM project_trackers
        WHERE review_issues <> 'off' AND starts_with(remote_container_id, 'pending:') = FALSE
        ON CONFLICT DO NOTHING
        """
    )


def forget_project(project_id: str) -> None:
    """A deleted project asks for nothing any more."""

    from app.services.postgres_database import database

    with database.connection() as conn:
        conn.execute("SET search_path TO workspace, public")
        set_option(conn, project_id, "off", "")
        reconcile_lists(conn)
        conn.commit()


def note_pending_changes(conn: Any, *, connector_id: str, container_id: str) -> None:
    """Ask for a new read when a pending hint is about an issue. A read put off by an error keeps its time."""

    conn.execute(
        """
        UPDATE repository_issue_lists SET read_after = NOW()
        WHERE connector_id = %s AND remote_container_id = %s AND read_after IS NULL
          AND EXISTS (
              SELECT 1 FROM remote_hints
              WHERE connector_id = %s AND remote_container_id = %s
                AND object_kind = 'issue' AND state = 'pending'
          )
        """,
        (connector_id, container_id, connector_id, container_id),
    )


def _wanted_labels(conn: Any, connector_id: str, container_id: str) -> Optional[set[str]]:
    """The labels that the projects ask for, in lower case; ``None`` when one wants every issue."""

    rows = conn.execute(
        """
        SELECT review_issues, review_issues_label FROM project_trackers
        WHERE connector_id = %s AND remote_container_id = %s AND review_issues <> 'off'
        """,
        (connector_id, container_id),
    ).fetchall()
    if any(row["review_issues"] == "all" for row in rows):
        return None
    return {str(row["review_issues_label"]).lower() for row in rows}


def _read_open_issues(
    adapter: Any, dest: Destination, labels: Optional[set[str]]
) -> tuple[list[RemoteIssue], bool]:
    """The newest open issues with one of the ``labels``, and whether there are more."""

    fetch = adapter.open_issue_pages(dest)
    found: dict[str, RemoteIssue] = {}
    cursor: Optional[str] = None
    for _page in range(MAX_PAGES):
        issues, cursor = fetch(cursor)
        for issue in issues:
            if labels is None or any(label.lower() in labels for label in issue.labels):
                found.setdefault(issue.externalId, issue)
        if not cursor or len(found) > MAX_ISSUES:
            break
    return list(found.values())[:MAX_ISSUES], bool(cursor) or len(found) > MAX_ISSUES


def refresh_list(conn: Any, dest: Destination, adapter: Any, *, due_only: bool = True) -> Optional[int]:
    """Read the repository's list, if it is kept and due. The number of issues kept, or ``None`` when none was read."""

    key = (dest.connectorId, dest.remoteContainerId)
    due = conn.execute(
        """
        SELECT 1 FROM repository_issue_lists
        WHERE connector_id = %s AND remote_container_id = %s AND (read_after <= NOW() OR NOT %s)
        """,
        (*key, due_only),
    ).fetchone()
    if due is None:
        return None
    try:
        issues, truncated = _read_open_issues(adapter, dest, _wanted_labels(conn, *key))
    except ProviderError as exc:
        # The last list stays: it is older, not wrong.
        conn.execute(
            """
            UPDATE repository_issue_lists
            SET read_after = NOW() + (%s * INTERVAL '1 second'), last_error = %s::jsonb
            WHERE connector_id = %s AND remote_container_id = %s
            """,
            (retry_seconds(exc), json.dumps(exc.to_dto()), *key),
        )
        return None
    conn.execute("DELETE FROM repository_issues WHERE connector_id = %s AND remote_container_id = %s", key)
    with conn.cursor() as cursor:
        cursor.executemany(
            """
            INSERT INTO repository_issues (
                connector_id, remote_container_id, external_id, number, url, title,
                labels, assignees, author, created_at, updated_at
            ) VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb, %s, %s, %s)
            """,
            [
                (
                    *key, issue.externalId, issue.number, issue.url, issue.title,
                    json.dumps(issue.labels), json.dumps([person.login for person in issue.assignees]),
                    issue.author.login, issue.createdAt, issue.version.updatedAt,
                )
                for issue in issues
            ],
        )
    conn.execute(
        """
        UPDATE repository_issue_lists
        SET read_at = NOW(), read_after = NULL, truncated = %s, last_error = NULL
        WHERE connector_id = %s AND remote_container_id = %s
        """,
        (truncated, *key),
    )
    return len(issues)



def issues_for_project(conn: Any, project_id: str, *, comments_schema: str = "comments") -> dict[str, Any]:
    """What Review lists: the kept issues this project asks for, without those of its own threads."""

    project = conn.execute(
        """
        SELECT p.connector_id, p.remote_container_id, p.review_issues, p.review_issues_label,
               c.provider, c.instance_kind, l.read_at, l.truncated, l.last_error
        FROM project_trackers p
        JOIN tracker_connectors c ON c.id = p.connector_id
        LEFT JOIN repository_issue_lists l
            ON l.connector_id = p.connector_id AND l.remote_container_id = p.remote_container_id
        WHERE p.project_id = %s AND p.review_issues <> 'off'
        """,
        (project_id,),
    ).fetchone()
    if project is None:
        return {"mode": "off", "provider": None, "issues": [], "readAt": None, "truncated": False, "error": None}
    label = str(project["review_issues_label"]).lower()
    rows = conn.execute(
        f"""
        SELECT number, url, title, labels, assignees, author, created_at AS "createdAt"
        FROM repository_issues i
        WHERE connector_id = %s AND remote_container_id = %s
          AND (%s = '' OR EXISTS (
              SELECT 1 FROM jsonb_array_elements_text(i.labels) AS name WHERE LOWER(name) = %s
          ))
          AND NOT EXISTS (
              SELECT 1 FROM {qual_checked(comments_schema, 'tracked_threads')} t
              JOIN {qual_checked(comments_schema, 'comments')} c ON c.id = t.comment_id
              WHERE t.connector_id = i.connector_id AND t.remote_container_id = i.remote_container_id
                AND t.external_id = i.external_id AND t.unlinked_at IS NULL
                AND c.project_id = %s AND c.deleted_at IS NULL
          )
        ORDER BY created_at DESC NULLS LAST, number DESC
        """,
        (project["connector_id"], project["remote_container_id"], label, label, project_id),
    ).fetchall()
    return {
        "mode": project["review_issues"],
        "provider": effective_provider(project["provider"], project["instance_kind"]),
        "issues": [dict(row) for row in rows],
        "readAt": project["read_at"],
        "truncated": bool(project["truncated"]),
        "error": (project["last_error"] or {}).get("message"),
    }


__all__ = [
    "MAX_ISSUES",
    "MODES",
    "forget_project",
    "issues_for_project",
    "normalize_option",
    "note_pending_changes",
    "reconcile_lists",
    "refresh_list",
    "set_option",
]
