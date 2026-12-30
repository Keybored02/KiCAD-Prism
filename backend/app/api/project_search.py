"""``GET /api/projects/{project_id}/search``: files, commits and comments of a project, for the command palette."""

from __future__ import annotations

import asyncio
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel

from app.api._helpers import get_project_for_role_or_404
from app.core.errors import Invalid
from app.core.security import AuthenticatedUser, require_viewer
from app.services import project_search

router = APIRouter(dependencies=[Depends(require_viewer)])

#: One letter is in almost everything.
_MIN_LENGTH = 2


class FoundFile(BaseModel):
    #: From the project's folder.
    path: str
    #: The name that matched, when it is one the file had before.
    earlier_name: Optional[str]
    #: Whether the content can be read, as in the project files listing.
    available: bool
    #: A schematic that is not a sheet of the project's design.
    outside_design: bool


class FoundCommit(BaseModel):
    hash: str
    author: str
    date: str
    #: The first line of the message.
    message: str
    #: The project file's name in this commit, when it was not the one it has now.
    earlier_project_file: Optional[str]


class FoundComment(BaseModel):
    """The thread that has the words, in its text or in a reply."""

    id: str
    author: str
    timestamp: str
    content: str
    contentFormat: Literal["plain", "md"] = "plain"
    status: str
    scope: Optional[str] = None
    context: str
    baseCommit: Optional[str] = None
    compareCommit: Optional[str] = None
    comparisonDomain: Optional[str] = None


class ProjectSearch(BaseModel):
    #: The commit of ``files``.
    resolved_commit: str
    #: The project's folder in the repository, or ``""`` for the top.
    folder: str
    #: The project file, from the top of the repository, or null when the commit does not have it.
    project_file: Optional[str]
    files: list[FoundFile]
    #: Newest first.
    commits: list[FoundCommit]
    #: Newest first, open and resolved.
    comments: list[FoundComment]


@router.get("/{project_id}/search", response_model=ProjectSearch, summary="Search the files, commits and comments of a project")
async def search_project(
    project_id: str,
    response: Response,
    q: str = Query(max_length=200, description="Words to find, in any order. At least two characters"),
    commit: Optional[str] = Query(default=None, description="Where to look for files. The checkout's HEAD by default"),
    ref: Optional[str] = Query(default=None, description="The branch whose commits to search. The checkout's by default"),
    limit: int = Query(default=8, ge=1, le=50, description="The most results of each kind"),
    user: AuthenticatedUser = Depends(require_viewer),
) -> dict[str, Any]:
    """
    A result has every word: a file in its path or in a name it had before, a
    commit in its message, author or hash, a comment in its thread.
    """
    text = q.strip()
    if len(text) < _MIN_LENGTH:
        raise Invalid(f"Search for at least {_MIN_LENGTH} characters")

    def search() -> dict[str, Any]:
        project = get_project_for_role_or_404(project_id, user.role)
        return project_search.search_project(project, text, commit=commit, ref=ref, role=user.role, limit=limit)

    response.headers["Cache-Control"] = "private, no-cache"
    return await asyncio.to_thread(search)
