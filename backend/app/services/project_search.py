"""Find the files, commits and review comments of a project by the words in them.

A file is found by the names it had too, as far as Git recognizes its renames.
Nothing is returned that the caller could not list: files come from the project
files listing, commits from the project's history, comments from its review.
"""

from __future__ import annotations

import posixpath
from typing import Any, Optional

from app.core.roles import Role
from app.services import project_files, project_outputs, project_service
from app.services.comments_store_review import ReviewFilters
from app.services.comments_store_service import comments_store
from app.services.file_lineage import former_names
from app.services.git_service import search_commits
from app.services.project_history_scope import is_within


def search_project(
    project: project_service.Project,
    text: str,
    *,
    commit: Optional[str],
    ref: Optional[str],
    role: Role,
    limit: int,
) -> dict[str, Any]:
    """The best ``limit`` of each kind: the files at ``commit``, the commits up to ``ref``, and every comment.

    A result has every word of ``text``, in any order and case.
    """

    words = tuple(dict.fromkeys(text.lower().split()))
    repo_path, history = project_outputs.history_context(project)
    threads, _next = comments_store.get_review_threads(
        project.id, project.path, ReviewFilters(status="all", words=words), limit=limit
    )
    return {
        **search_files(project, words, commit=commit, role=role, limit=limit),
        "commits": search_commits(repo_path, ref, history, words, limit),
        "comments": threads["threads"],
    }


def search_files(
    project: project_service.Project, words: tuple[str, ...], *, commit: Optional[str], role: Role, limit: int
) -> dict[str, Any]:
    location = project_outputs.project_location(project)
    listing = project_files.list_files(project, commit, role)
    folder, sha = listing["folder"], listing["resolved_commit"]
    hidden = project_files.hidden_from(project, role)
    former = former_names(location.repo_root, str(location.repo_root.resolve()), sha)

    def shown(name: str) -> str:
        """An earlier name, without the folder when that was not this project's: it may tell of a hidden one."""

        inside = is_within(name, folder) and not hidden(name)
        return posixpath.relpath(name, folder or ".") if inside else posixpath.basename(name)

    found = []
    for file in listing["files"]:
        if file["kind"] != "file":
            continue
        rank, earlier = _rank(file["path"], words), None
        if rank is None:
            names = map(shown, former.get(posixpath.join(folder, file["path"]), ()))
            earlier = next((name for name in names if _has(name, words)), None)
            if earlier is None:
                continue
            rank = 4
        found.append((rank, file["path"], {**file, "earlier_name": earlier}))
    found.sort(key=lambda entry: entry[:2])
    own = posixpath.join(folder, location.anchor) if location.anchor else None
    return {
        "resolved_commit": sha,
        "folder": folder,
        "project_file": own if any(posixpath.join(folder, file["path"]) == own for file in listing["files"]) else None,
        "files": [file for _rank_, _path, file in found[:limit]],
    }


def _has(text: str, words: tuple[str, ...]) -> bool:
    text = text.lower()
    return all(word in text for word in words)


def _rank(path: str, words: tuple[str, ...]) -> Optional[int]:
    """How well ``path`` answers, from 0, the exact name; ``None`` when it does not."""

    if not _has(path, words):
        return None
    name = posixpath.basename(path).lower()
    text = " ".join(words)
    if text in (name, posixpath.splitext(name)[0]):
        return 0
    if name.startswith(text):
        return 1
    return 2 if _has(name, words) else 3


__all__ = ["search_files", "search_project"]
