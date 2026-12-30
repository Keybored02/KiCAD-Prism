"""Download a project at one commit as a zip that opens in KiCad."""

from __future__ import annotations

from typing import IO, Any, Iterator, Optional

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse

from app.api._blocking import run_large_read
from app.api._helpers import attachment_disposition, authorized_project
from app.core.security import AuthenticatedUser, require_viewer
from app.services import event_log, project_package

router = APIRouter()

_CHUNK = 256 * 1024


def _chunks(file: IO[bytes]) -> Iterator[bytes]:
    with file:
        while chunk := file.read(_CHUNK):
            yield chunk


@router.get(
    "/{project_id}/package.zip",
    response_class=StreamingResponse,
    responses={200: {"content": {"application/zip": {}}, "description": "The project's KiCad files, zipped"}},
    summary="Download a project as a zip",
)
async def get_project_package(
    project_id: str,
    commit: Optional[str] = Query(default=None, max_length=200, description="Default: the project's default branch"),
    contents: project_package.Contents = Query(
        default="libraries", description="The design only, with its libraries, or with its libraries and 3D models"
    ),
    user: AuthenticatedUser = Depends(require_viewer),
) -> StreamingResponse:
    """The files the design uses at one commit. ``PACK.txt`` in the zip lists what could not be included.

    Every download is in the event log.
    """

    def build() -> project_package.Package:
        row: dict[str, Any] = authorized_project(user, project_id, "project_download")
        package = project_package.build(row, row.get("display_name") or row["name"], commit, contents)
        event_log.record_quietly(
            "project.downloaded",
            project_id=project_id,
            payload={"commit": package.commit, "contents": contents, "by": user.email},
        )
        return package

    package = await run_large_read(build)
    return StreamingResponse(
        _chunks(package.file),
        media_type="application/zip",
        headers={
            "Content-Disposition": attachment_disposition(package.name),
            "Content-Length": str(package.size),
            "Cache-Control": "private, no-cache",
            "X-Content-Type-Options": "nosniff",
        },
    )
