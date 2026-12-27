"""``GET /api/projects/{project_id}/review-threads``: the review list of a project."""

from __future__ import annotations

import asyncio
from typing import Any, List, Literal, Optional

from fastapi import APIRouter, Depends, Query, Response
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


@router.get(
    "/{project_id}/review-threads",
    response_model=ReviewThreads,
    response_model_exclude_unset=True,
    summary="List a project's review threads",
)
async def list_review_threads(
    project_id: str,
    response: Response,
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
    limit: int = Query(default=50, ge=1, le=200),
    page_cursor: Optional[str] = Query(default=None, alias="cursor", max_length=512),
    user: AuthenticatedUser = Depends(require_viewer),
) -> dict[str, Any]:
    """
    Threads on the design and on every comparison, with their replies. `commentClass`,
    `severity` and `author` can be repeated to accept more than one value.
    """
    filters = ReviewFilters(status, scope, tuple(commentClass), tuple(severity), tuple(author), issue)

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
