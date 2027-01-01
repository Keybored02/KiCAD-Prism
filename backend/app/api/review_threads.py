"""``GET /api/projects/{project_id}/review-threads``: the review list of a project, and the same list as a file."""

from __future__ import annotations

import asyncio
import re
import tempfile
from datetime import datetime, timezone
from typing import IO, Any, Iterator, List, Literal, Optional

from fastapi import APIRouter, Depends, Query, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.api._helpers import get_project_for_role_or_404
from app.api.comments_models import CommentView
from app.api.pagination import decode_position, encode_position
from app.core.security import AuthenticatedUser, require_viewer
from app.services import comment_permissions
from app.services.comment_capabilities import with_capabilities
from app.services.comments_store_review import ReviewFilters
from app.services.comments_store_service import comments_store

router = APIRouter(dependencies=[Depends(require_viewer)])

#: A report larger than this waits on disk while it is sent, not in memory.
_REPORT_IN_MEMORY = 8 * 1024 * 1024
_CHUNK = 1024 * 1024


class ReviewAuthor(BaseModel):
    #: What to send as ``author`` to see only their threads.
    key: str
    name: str
    #: Their threads under the other filters.
    count: int


class ReviewThreads(BaseModel):
    #: Newest first. A thread on a comparison has ``scope`` "comparison" and its two commits.
    threads: List[CommentView]
    #: The threads under the filters, on every page.
    total: int
    authors: List[ReviewAuthor]
    #: This project publishes threads as issues, or has some that were.
    issues: bool
    #: The change-feed position this list is current to (not a page cursor).
    cursor: int
    #: Send it back as ``cursor`` for the next page; absent on the last one.
    nextCursor: Optional[str] = None


def review_filters(
    status: Literal["open", "resolved", "all"] = "open",
    scope: Optional[Literal["canvas", "comparison"]] = Query(
        default=None, description="Only threads on the design (canvas), or only those on a comparison"
    ),
    commentClass: List[Literal["general", "observation", "question", "task"]] = Query(default=[]),
    severity: List[Literal["info", "minor", "major", "critical"]] = Query(default=[]),
    author: List[str] = Query(default=[], max_length=50, description="The `key` of one of the `authors`"),
    issue: Optional[Literal["linked", "none", "failed"]] = Query(
        default=None, description="Only threads with an issue, without one, or whose issue is not synced"
    ),
) -> ReviewFilters:
    """What the list and its report take. The lists can be repeated to accept more than one value."""
    return ReviewFilters(status, scope, tuple(commentClass), tuple(severity), tuple(author), issue)


@router.get(
    "/{project_id}/review-threads",
    response_model=ReviewThreads,
    response_model_exclude_unset=True,
    summary="List a project's review threads",
)
async def list_review_threads(
    project_id: str,
    response: Response,
    filters: ReviewFilters = Depends(review_filters),
    limit: int = Query(default=50, ge=1, le=200),
    page_cursor: Optional[str] = Query(default=None, alias="cursor", max_length=512),
    user: AuthenticatedUser = Depends(require_viewer),
) -> dict[str, Any]:
    """
    Threads on the design and on every comparison, with their replies. `commentClass`,
    `severity` and `author` can be repeated to accept more than one value.
    """

    def read() -> dict[str, Any]:
        project = get_project_for_role_or_404(project_id, user.role)
        page_scope = f"review:{project.id}:{filters.fingerprint()}"
        after = decode_position(page_cursor, page_scope) if page_cursor else None
        listing, following = comments_store.get_review_threads(
            project.id, project.path, filters, limit=limit, after=after
        )
        if following:
            listing["nextCursor"] = encode_position(page_scope, *following)
        actor = comment_permissions.resolve_reader(user)
        listing["threads"] = [with_capabilities(thread, actor) for thread in listing["threads"]]
        return listing

    response.headers["Cache-Control"] = "private, no-cache"
    return await asyncio.to_thread(read)


def _chunks(spool: IO[bytes]) -> Iterator[bytes]:
    with spool:
        while chunk := spool.read(_CHUNK):
            yield chunk


@router.get(
    "/{project_id}/review-threads/report",
    response_class=StreamingResponse,
    responses={
        200: {
            "content": {"application/zip": {}},
            "description": "The threads as Markdown plus their attachments, zipped",
        }
    },
    summary="Download a project's review threads",
)
async def get_review_report(
    project_id: str,
    filters: ReviewFilters = Depends(review_filters),
    user: AuthenticatedUser = Depends(require_viewer),
) -> StreamingResponse:
    """Every thread that the review list has under the same filters, for a reader outside Prism."""

    def build() -> tuple[IO[bytes], int, str]:
        project = get_project_for_role_or_404(project_id, user.role)
        name = project.display_name or project.name
        title = f"{name}: {'' if filters.status == 'all' else f'{filters.status} '}review threads"
        spool = tempfile.SpooledTemporaryFile(max_size=_REPORT_IN_MEMORY)
        try:
            comments_store.write_review_report(project.id, project.path, filters, title, spool)
        except BaseException:
            spool.close()
            raise
        size = spool.tell()
        spool.seek(0)
        return spool, size, name

    spool, size, name = await asyncio.to_thread(build)
    safe = re.sub(r"[^A-Za-z0-9._-]+", "-", name).strip("-") or "project"
    return StreamingResponse(
        _chunks(spool),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{safe}-review-{datetime.now(timezone.utc):%Y-%m-%d}.zip"',
            "Content-Length": str(size),
            "Cache-Control": "private, no-cache",
            "X-Content-Type-Options": "nosniff",
        },
    )
