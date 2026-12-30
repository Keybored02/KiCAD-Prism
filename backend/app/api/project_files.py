"""The files in a project's folder at a commit.

``GET /api/projects/{project_id}/project-files`` lists them all, with the commit
that last changed each. ``.../project-files/content`` serves one of them.
``.../project-files/changes`` says what is different since an earlier revision,
and ``.../project-files/deleted`` names the files that are not there any more.
The output and documentation routes list only the folders named in the settings.
"""

from __future__ import annotations

import asyncio
from dataclasses import asdict
from typing import Annotated, Any, Literal, Optional

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel

from app.api._blocking import run_large_read
from app.api._helpers import commit_file_response, get_project_for_role_or_404, revision_cache_headers
from app.core.security import AuthenticatedUser, require_viewer
from app.services import project_file_changes, project_files

router = APIRouter(dependencies=[Depends(require_viewer)])


class ProjectFile(BaseModel):
    #: From the project's folder.
    path: str
    kind: Literal["file", "link", "submodule"]
    #: The real size of a Git LFS file. A submodule has none.
    size: Optional[int]
    #: The last commit that changed the file, or null when the clone does not go back that far.
    commit: Optional[str]
    #: Whether the content can be read. False for a link, a submodule, and a
    #: Git LFS file that was not downloaded to the server.
    available: bool
    #: A schematic that is not a sheet of the project's design.
    outside_design: bool


Around = Annotated[
    Optional[str],
    Query(description="Start from this folder of the repository, which has the project's in it. Empty for the top"),
]


class ProjectFileCommit(BaseModel):
    hash: str
    author: str
    date: str
    message: str


class ProjectFiles(BaseModel):
    resolved_commit: str
    #: The folder of the repository that the paths start from, or ``""`` for the top.
    folder: str
    #: The project's folder in the repository: ``folder``, unless another one was asked for.
    project_folder: str
    files: list[ProjectFile]
    #: The commits named by ``files``, newest first.
    commits: list[ProjectFileCommit]


class ChangedFile(BaseModel):
    #: From the top of the repository. A removed file has the name it had.
    path: str
    change: Literal["added", "modified", "renamed", "removed"]
    #: What a renamed file was called at the earlier revision.
    earlier_path: Optional[str]


class ProjectFileChanges(BaseModel):
    #: The earlier revision, and the one it is compared with.
    since: str
    #: The project's folder at the earlier revision.
    since_project_folder: str
    resolved_commit: str
    folder: str
    files: list[ChangedFile]


class DeletedProjectFiles(BaseModel):
    resolved_commit: str
    folder: str
    #: From the top of the repository, the last deleted first.
    files: list[str]


@router.get("/{project_id}/project-files", response_model=ProjectFiles, summary="List every file of a project")
async def list_project_files(
    project_id: str,
    response: Response,
    commit: Optional[str] = Query(default=None, description="A commit or a branch. The checkout's HEAD by default"),
    folder: Around = None,
    user: AuthenticatedUser = Depends(require_viewer),
) -> dict[str, Any]:
    """
    The files in the project's folder, or in a folder around it. Those of
    another project are left out when the caller cannot see that project.
    """

    def _load() -> dict[str, Any]:
        return project_files.list_files(get_project_for_role_or_404(project_id, user.role), commit, user.role, folder)

    response.headers["Cache-Control"] = "private, no-cache"
    return await asyncio.to_thread(_load)


@router.get(
    "/{project_id}/project-files/content",
    responses={200: {"description": "The file's bytes at that commit.", "content": {"*/*": {}}}},
    summary="Serve one file of a project",
)
async def get_project_file_content(
    project_id: str,
    request: Request,
    path: str = Query(min_length=1, description="The file, from the project's folder or from `folder`"),
    commit: Optional[str] = Query(default=None, description="A commit or a branch. The checkout's HEAD by default"),
    folder: Around = None,
    user: AuthenticatedUser = Depends(require_viewer),
):
    """A file that the listing leaves out is a 404."""

    def _load():
        project = get_project_for_role_or_404(project_id, user.role)
        file = project_files.read_file(project, commit, path, user.role, folder)
        return commit_file_response(file, headers=revision_cache_headers(commit), request=request)

    return await run_large_read(_load)


@router.get(
    "/{project_id}/project-files/changes",
    response_model=ProjectFileChanges,
    summary="List the files that changed since a revision",
)
async def list_project_file_changes(
    project_id: str,
    response: Response,
    since: str = Query(min_length=1, description="The earlier commit, tag or branch"),
    commit: Optional[str] = Query(default=None, description="A commit or a branch. The checkout's HEAD by default"),
    folder: Around = None,
    user: AuthenticatedUser = Depends(require_viewer),
) -> dict[str, Any]:
    """
    The files whose content or name is different. A file that changed and went
    back is not listed, nor one that only moved with the project's folder.
    """

    def _load() -> dict[str, Any]:
        project = get_project_for_role_or_404(project_id, user.role)
        return asdict(project_file_changes.changes_since(project, since, commit, user.role, folder))

    response.headers["Cache-Control"] = "private, no-cache"
    return await asyncio.to_thread(_load)


@router.get(
    "/{project_id}/project-files/deleted",
    response_model=DeletedProjectFiles,
    summary="List the files that were deleted from a project",
)
async def list_deleted_project_files(
    project_id: str,
    response: Response,
    commit: Optional[str] = Query(default=None, description="A commit or a branch. The checkout's HEAD by default"),
    folder: Around = None,
    user: AuthenticatedUser = Depends(require_viewer),
) -> dict[str, Any]:
    """
    A renamed file is not deleted. Files from where the project was before are
    listed too. The file history serves the versions of each.
    """

    def _load() -> dict[str, Any]:
        project = get_project_for_role_or_404(project_id, user.role)
        return asdict(project_file_changes.deleted_files(project, commit, user.role, folder))

    response.headers["Cache-Control"] = "private, no-cache"
    return await asyncio.to_thread(_load)
