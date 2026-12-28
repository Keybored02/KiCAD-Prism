"""The review list: a project's threads from the design and from every comparison.

The comments listing answers for the design only, and the comparison listing for
one pair of commits. This one answers "what is still open", so it reads both.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime
from typing import Dict, List, Optional, Tuple

from app.services import comment_live_events
from app.services.comments_store_codec import _COMMENT_COLUMNS

#: Comments from before accounts were kept have no user, so their name stands for them.
_AUTHOR_KEY = "COALESCE(author_user_id, author)"

_HAS_WORD = """(
    STRPOS(LOWER(content), %s) > 0 OR STRPOS(LOWER(author), %s) > 0 OR LOWER(element_ref) = %s
    OR EXISTS (
        SELECT 1 FROM comment_replies reply
        WHERE reply.comment_id = comments.id AND reply.deleted_at IS NULL
          AND (STRPOS(LOWER(reply.content), %s) > 0 OR STRPOS(LOWER(reply.author), %s) > 0)
    )
)"""

#: The last thread of a page: the next page starts after it.
Position = Tuple[datetime, str]


@dataclass(frozen=True)
class ReviewFilters:
    """What the list shows. An empty filter leaves everything in."""

    status: str = "open"
    scope: Optional[str] = None
    classes: Tuple[str, ...] = ()
    severities: Tuple[str, ...] = ()
    authors: Tuple[str, ...] = ()
    #: In lower case. Each one is somewhere in the thread: its text, its author, a reply, or the part it is on.
    words: Tuple[str, ...] = ()

    def fingerprint(self) -> str:
        """The same for the same filters, whatever the order they were given in."""
        lists = (self.classes, self.severities, self.authors, self.words)
        parts = [self.status, self.scope, *(sorted(set(v)) for v in lists)]
        return hashlib.sha256(json.dumps(parts).encode("utf-8")).hexdigest()[:16]

    def where(self, project_id: str, *, by_author: bool = True) -> Tuple[str, List[object]]:
        clauses = ["project_id = %s", "deleted_at IS NULL"]
        params: List[object] = [project_id]
        if self.status != "all":
            clauses.append("UPPER(status) = %s")
            params.append(self.status.upper())
        if self.scope:
            clauses.append("scope = 'comparison'" if self.scope == "comparison" else "scope <> 'comparison'")
        wanted = [("comment_class", self.classes), ("severity", self.severities)]
        if by_author:
            wanted.append((_AUTHOR_KEY, self.authors))
        for column, values in wanted:
            if values:
                clauses.append(f"{column} = ANY(%s)")
                params.append(list(values))
        for word in self.words:
            clauses.append(_HAS_WORD)
            params += [word] * _HAS_WORD.count("%s")
        return " AND ".join(clauses), params


class CommentsStoreReviewMixin:
    def get_review_threads(
        self,
        project_id: str,
        project_path: str,
        filters: ReviewFilters,
        *,
        limit: int,
        after: Optional[Position] = None,
    ) -> Tuple[Dict, Optional[Position]]:
        """One page, newest first, and where the next one starts.

        Pages continue from a thread, not from a row number: resolving threads
        while reading the open ones would otherwise make the next page skip some.
        """
        self.initialize()
        where, params = filters.where(project_id)
        others, others_params = filters.where(project_id, by_author=False)
        with self._connect() as conn, conn.transaction():
            self._bootstrap_project_if_needed(conn, project_id, project_path)
            # Before the rows, as in the comments listing: a change made meanwhile is announced after it.
            cursor = comment_live_events.current_cursor(conn, project_id)
            total = conn.execute(f"SELECT COUNT(*) AS count FROM comments WHERE {where}", params).fetchone()["count"]
            authors = conn.execute(
                f"""
                SELECT {_AUTHOR_KEY} AS key, (ARRAY_AGG(author ORDER BY timestamp DESC))[1] AS name, COUNT(*) AS count
                FROM comments
                WHERE {others}
                GROUP BY 1
                ORDER BY LOWER((ARRAY_AGG(author ORDER BY timestamp DESC))[1]), 1
                """,
                others_params,
            ).fetchall()
            rows = conn.execute(
                f"""
                SELECT {_COMMENT_COLUMNS}
                FROM comments
                WHERE {where}{" AND (timestamp, id) < (%s, %s)" if after else ""}
                ORDER BY timestamp DESC, id DESC
                LIMIT %s
                """,
                [*params, *(after or ()), limit + 1],
            ).fetchall()
            page = rows[:limit]
            listing = {
                "threads": self._rows_to_threads(conn, project_id, page, trackers=True),
                "total": total,
                "authors": [dict(row) for row in authors],
                "cursor": cursor,
            }
        return listing, (page[-1]["timestamp"], page[-1]["id"]) if len(rows) > limit else None
