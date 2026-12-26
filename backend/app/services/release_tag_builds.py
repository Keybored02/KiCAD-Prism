"""The Release Studio build behind a project's Git tags.

A tag published from Prism has a publish record that names its build. A tag
made by hand, or one that was moved to another commit since, has none.

The publish record outlives the release on GitHub or GitLab, which can be
deleted there. ``forge_releases`` asks; it is apart from ``with_builds`` so
that a slow or unreachable forge never holds up the list of releases.
"""

from __future__ import annotations

import re
import threading
import time
from collections import OrderedDict
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from app.services import forge_publish_service
from app.services.git_service import PublishedTags
from app.services.workspace_connection import connect

#: ``psu-`` of ``psu-v1.2``. Not ``v1.2-`` of ``v1.2-3``, which has no prefix.
_PREFIXED_TAG_RE = re.compile(r"(?!v?\d[\d.]*[-_])(.*[-_])v?\d[\w.]*(?:-[A-Za-z][\w.]*)?$")
_UNSAFE_TAG_CHARS_RE = re.compile(r"[^A-Za-z0-9._-]+")

_FORGE_TTL_SECONDS = 60.0
_FORGE_CACHE_MAX = 256
_forge_lock = threading.Lock()
#: By repository and published tags, so that a new publish is a new question.
_forge_answers: OrderedDict[tuple[str, frozenset[str]], tuple[float, dict[str, str] | None]] = OrderedDict()


def published_tags(project_id: str) -> PublishedTags:
    """The tags published in the project's repository, by it and by the other projects there."""

    with connect() as conn:
        records = conn.execute(
            """
            SELECT record.tag, record.commit_sha, record.project_id
            FROM ws_release_publish_records record
            JOIN ws_projects project ON project.id = record.project_id
            WHERE project.repo_id = (SELECT repo_id FROM ws_projects WHERE id = %s)
            """,
            (project_id,),
        ).fetchall()
    own = {record["tag"]: record["commit_sha"].lower() for record in records if record["project_id"] == project_id}
    return PublishedTags(own, frozenset(record["tag"] for record in records) - own.keys())


def tag_prefix(project_id: str, project_name: str, *, shares_repository: bool) -> str:
    """How the project's next tag should start: as its last published one, or with its name.

    Tags belong to the repository, so its boards need different ones. Empty
    when no prefix is needed.
    """

    with connect() as conn:
        last = conn.execute(
            "SELECT tag FROM ws_release_publish_records WHERE project_id = %s ORDER BY created_at DESC LIMIT 1",
            (project_id,),
        ).fetchone()
    if last:
        match = _PREFIXED_TAG_RE.match(last["tag"])
        return match[1] if match else ""
    name = _UNSAFE_TAG_CHARS_RE.sub("-", project_name).strip("-._")
    return f"{name[:60]}-" if shares_repository and name else ""


def with_builds(project_id: str, releases: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Copies of *releases* (rows with ``tag`` and ``full_hash``), each with its ``build`` or ``None``."""

    rows = list(releases)
    builds = _published_builds(project_id, [str(row["tag"]) for row in rows])
    return [{**row, "build": builds.get((row["tag"], row["full_hash"]))} for row in rows]


def _published_builds(project_id: str, tags: Sequence[str]) -> dict[tuple[str, str], dict[str, Any]]:
    """The published build of each tag, by tag and commit, with the approvals it was published under."""

    if not tags:
        return {}
    with connect() as conn:
        records = conn.execute(
            """
            SELECT tag, commit_sha, build_id, published_by, created_at, forge_url
            FROM ws_release_publish_records
            WHERE project_id = %s AND tag = ANY(%s)
            """,
            (project_id, list(tags)),
        ).fetchall()
        # The last decision of each slot counts, and only for the files that were published.
        approvals = conn.execute(
            """
            SELECT last.build_id, last.slot, last.actor, last.created_at
            FROM (
                SELECT DISTINCT ON (build_id, slot) *
                FROM ws_release_review_decisions
                WHERE build_id = ANY(%s)
                ORDER BY build_id, slot, created_at DESC
            ) last
            JOIN ws_release_publish_records p
              ON p.build_id = last.build_id AND p.dossier_digest = last.dossier_digest
            WHERE last.decision = 'approved'
            ORDER BY last.slot
            """,
            ([record["build_id"] for record in records],),
        ).fetchall() if records else []
    return {
        (record["tag"], record["commit_sha"].lower()): {
            "build_id": record["build_id"],
            "published_by": record["published_by"],
            "published_at": record["created_at"].isoformat(),
            "forge_url": record["forge_url"],
            "approvals": [
                {"slot": row["slot"], "actor": row["actor"], "approved_at": row["created_at"].isoformat()}
                for row in approvals
                if row["build_id"] == record["build_id"]
            ],
        }
        for record in records
    }


def forge_releases(project_id: str, repo_url: str) -> list[dict[str, str]]:
    """The releases published from Prism, and whether the forge still has them.

    ``state`` is ``present``, ``deleted``, or ``unknown`` when the forge could
    not tell: no token, no access, or no answer. Then the recorded page stands.
    """

    with connect() as conn:
        records = conn.execute(
            """
            SELECT tag, forge_url FROM ws_release_publish_records
            WHERE project_id = %s ORDER BY created_at DESC
            """,
            (project_id,),
        ).fetchall()
    if not records:
        return []
    found = _release_urls(repo_url, frozenset(record["tag"] for record in records))
    if found is None:
        return [{"tag": record["tag"], "state": "unknown", "url": record["forge_url"]} for record in records]
    return [
        {"tag": record["tag"], "state": "present", "url": found[record["tag"]] or record["forge_url"]}
        if record["tag"] in found
        else {"tag": record["tag"], "state": "deleted", "url": ""}
        for record in records
    ]


def _release_urls(repo_url: str, tags: frozenset[str]) -> dict[str, str] | None:
    """The forge's page of each tag that has a release, or ``None`` when it could not tell. Kept for a minute."""

    key = (repo_url, tags)
    with _forge_lock:
        answer = _forge_answers.get(key)
        if answer is not None and time.monotonic() - answer[0] < _FORGE_TTL_SECONDS:
            return answer[1]
    try:
        urls: dict[str, str] | None = forge_publish_service.forge_for(repo_url).release_urls(tags)
    except forge_publish_service.ForgePublishError:
        urls = None
    with _forge_lock:
        _forge_answers[key] = (time.monotonic(), urls)
        _forge_answers.move_to_end(key)
        while len(_forge_answers) > _FORGE_CACHE_MAX:
            _forge_answers.popitem(last=False)
    return urls


__all__ = ["forge_releases", "published_tags", "tag_prefix", "with_builds"]
