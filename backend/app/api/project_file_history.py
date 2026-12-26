"""The history of one project file, through renames, and the file at a commit of it.

``GET /api/projects/{project_id}/file-history?path=`` lists the commits that
changed the file, with the name it had in each. ``.../file-history/content``
serves the file as it was in one of them: the caller names today's file and the
server finds the old name, so nothing outside that history can be read.
``.../file-history/design`` says which file the sheets and the board are, and
how often they changed since each comment on them.
"""

from __future__ import annotations

import asyncio
from dataclasses import asdict
from typing import Any, Optional

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel

from app.api._blocking import run_large_read
from app.api._helpers import commit_file_response, get_project_for_role_or_404
from app.core.security import AuthenticatedUser, require_viewer
from app.services import comment_file_changes, git_service, project_file_history, project_outputs
from app.services.comments_store_service import comments_store
from app.services.file_lineage import Reason
from app.services.project_file_history import CanSee
from app.services.workspace_service import workspace

router = APIRouter(dependencies=[Depends(require_viewer)])


class FileHistoryCommit(BaseModel):
    hash: str
    full_hash: str
    author: str
    email: str
    date: str
    message: str
    #: The file's name in this commit, from the top of the repository.
    path: str
    #: The commit deleted the file: there is no content to open.
    removed: bool
    #: Whether the project can be opened at this commit.
    project_present: bool
    #: The project file's name in this commit, when it was not today's.
    earlier_project_file: Optional[str]


class FileHistoryLink(BaseModel):
    """The commit in which ``old`` became ``new``."""

    commit: str
    old: str
    new: str
    #: ``probable`` is a guess, and must be shown as one. The others are certain.
    reason: Reason


class FileVersion(BaseModel):
    commit: str
    #: The file's name in this commit, from the top of the repository.
    path: str


class ProjectFileHistory(BaseModel):
    path: str
    resolved_ref_sha: str
    #: The newest commit that has the file. For a deleted file, what it last was.
    last_version: Optional[FileVersion]
    commits: list[FileHistoryCommit]
    links: list[FileHistoryLink]
    total: int
    limit: int
    offset: int
    has_more: bool
    #: Commits are missing: the file was in another project, which the caller cannot see.
    in_other_project: bool


class ChangesSinceComment(BaseModel):
    comment_id: str
    #: The comment's sheet or board at ``ref``, from the top of the repository.
    path: str
    #: The commits that changed it after the revision the comment was written on.
    changes: int


class DesignFileHistory(BaseModel):
    #: The project file at ``ref``, from the top of the repository. The sheets are beside it.
    project_file: str
    #: Only the comments whose sheet or board changed since.
    comments: list[ChangesSinceComment]


def _can_see(user: AuthenticatedUser) -> CanSee:
    return lambda project_id: workspace.get_project_for_role(project_id, user.role) is not None


@router.get("/{project_id}/file-history", response_model=ProjectFileHistory, summary="History of one project file")
async def get_project_file_history(
    project_id: str,
    response: Response,
    path: str = Query(min_length=1, description="The file at ``ref``, from the top of the repository"),
    ref: Optional[str] = None,
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    user: AuthenticatedUser = Depends(require_viewer),
) -> dict[str, Any]:
    """
    The commits that changed a file, newest first, through renames, folder
    moves, merges and deletions. ``ref`` is the checkout's HEAD by default.
    """

    def _load() -> dict[str, Any]:
        project = get_project_for_role_or_404(project_id, user.role)
        history = project_file_history.file_history(project, path, ref, _can_see(user), user.role)
        page = history.commits[offset : offset + limit]
        repo_path, _sub_path = project_outputs.repo_context(project)
        commits = git_service.read_commits(repo_path, [sha for sha, _name in page], history.project_file)
        last = next((entry for entry in history.commits if entry[0] not in history.removed), None)
        return {
            "path": history.path,
            "resolved_ref_sha": history.resolved_ref_sha,
            "last_version": {"commit": last[0], "path": last[1]} if last else None,
            "commits": [
                {
                    **commit,
                    "path": name,
                    "removed": sha in history.removed,
                    "earlier_project_file": history.earlier_project_files.get(sha),
                }
                for commit, (sha, name) in zip(commits, page)
            ],
            "links": [asdict(link) for link in history.links],
            "total": len(history.commits),
            "limit": limit,
            "offset": offset,
            "has_more": offset + len(page) < len(history.commits),
            "in_other_project": history.in_other_project,
        }

    response.headers["Cache-Control"] = "private, no-cache"
    return await asyncio.to_thread(_load)


@router.get(
    "/{project_id}/file-history/content",
    responses={200: {"description": "The file's bytes at that commit.", "content": {"*/*": {}}}},
    summary="Serve a file as it was in one commit of its history",
)
async def get_project_file_history_content(
    project_id: str,
    commit: str,
    path: str = Query(min_length=1, description="The file at ``ref``, from the top of the repository"),
    ref: Optional[str] = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """The file under the name it had then. A commit outside its history is a 404."""

    def _load():
        project = get_project_for_role_or_404(project_id, user.role)
        return commit_file_response(project_file_history.read_file(project, path, commit, ref, _can_see(user), user.role))

    return await run_large_read(_load)


@router.get(
    "/{project_id}/file-history/design",
    response_model=DesignFileHistory,
    summary="How often sheets and board changed since each comment",
)
async def get_project_design_file_history(
    project_id: str,
    response: Response,
    ref: Optional[str] = None,
    user: AuthenticatedUser = Depends(require_viewer),
) -> dict[str, Any]:
    """
    Changes are counted up to ``ref``, the checkout's HEAD by default. A comment
    without a revision, or on one that is not in the history of ``ref``, is not listed.
    """

    def _load() -> dict[str, Any]:
        project = get_project_for_role_or_404(project_id, user.role)
        project_file = comment_file_changes.project_file_at(project, ref)
        comments = comments_store.get_comments_file(project.id, project.path)["comments"]
        changes = comment_file_changes.changes_since_comments(project, ref, comments, _can_see(user), user.role)
        return {"project_file": project_file, "comments": [asdict(change) for change in changes]}

    response.headers["Cache-Control"] = "private, no-cache"
    return await asyncio.to_thread(_load)
