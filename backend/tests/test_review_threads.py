"""The review list: threads from the design and from comparisons, filtered and paged."""

from __future__ import annotations

import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.api import review_threads  # noqa: E402
from app.api.pagination import encode_cursor  # noqa: E402
from app.core.errors import install_error_handlers  # noqa: E402
from app.core.security import AuthenticatedUser, require_viewer  # noqa: E402
from app.services.comments_store_review import ReviewFilters  # noqa: E402
from support.postgres import comments_store_on, requires_scratch_postgres, scratch_schema  # noqa: E402

VIEWER = AuthenticatedUser(email="viewer@example.com", name="Viewer", role="viewer", user_id="u_viewer")
START = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)
BASE, COMPARE = "1" * 40, "2" * 40


@requires_scratch_postgres()
class ReviewThreadsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.store = comments_store_on(scratch_schema(self, "review_threads", create=False))
        self.store.initialize()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.project = SimpleNamespace(id="prj", path=folder.name)

        def find(project_id: str, role: str):
            if project_id != "prj":
                raise HTTPException(404, "Project not found")
            return self.project

        for name, value in (("comments_store", self.store), ("get_project_for_role_or_404", find)):
            patcher = patch.object(review_threads, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        app = FastAPI()
        install_error_handlers(app)
        app.include_router(review_threads.router, prefix="/api/projects")
        app.dependency_overrides[require_viewer] = lambda: VIEWER
        self.client = TestClient(app)

    def add(self, comment_id: str, minute: int, **values) -> None:
        row = {
            "id": comment_id, "project_id": "prj", "author": "Ada", "author_user_id": "u_ada", "author_kind": "user",
            "timestamp": START + timedelta(minutes=minute), "status": "OPEN", "context": "PCB",
            "location_x": 1.0, "location_y": 2.0, "content": f"About {comment_id}",
        } | values
        if row.get("scope") == "comparison":
            row |= {"base_commit": BASE, "compare_commit": COMPARE, "comparison_domain": "PCB"}
        with self.store._connect() as conn:
            conn.execute(
                f"INSERT INTO comments ({', '.join(row)}) VALUES ({', '.join(['%s'] * len(row))})", tuple(row.values())
            )

    def ask(self, expect: int = 200, project: str = "prj", **params) -> dict:
        response = self.client.get(f"/api/projects/{project}/review-threads", params=params)
        self.assertEqual(response.status_code, expect, response.text)
        return response.json()

    def ids(self, **params) -> list[str]:
        return [thread["id"] for thread in self.ask(**params)["threads"]]

    def test_finds_threads_by_their_words(self) -> None:
        self.add("text", 0, content="The 100% Voltage drop")
        self.add("reply", 1)
        self.add("part", 2, element_ref="U1", status="RESOLVED")
        self.add("other-part", 3, element_ref="U10")
        with self.store._connect() as conn:
            for reply, deleted in (("On the voltage", None), ("Forget the ripple", START)):
                conn.execute(
                    "INSERT INTO comment_replies (id, comment_id, project_id, author, timestamp, content, deleted_at)"
                    " VALUES (%s, 'reply', 'prj', 'Grace', %s, %s, %s)", (reply, START, reply, deleted),
                )

        def find(*words: str) -> list[str]:
            filters = ReviewFilters(status="all", words=words)
            found, _next = self.store.get_review_threads("prj", self.project.path, filters, limit=10)
            return [thread["id"] for thread in found["threads"]]

        self.assertEqual(find("voltage"), ["reply", "text"])
        self.assertEqual(find("voltage", "100%"), ["text"])
        self.assertEqual(find("grace", "about"), ["reply"])
        self.assertEqual(find("ripple"), [])
        self.assertEqual(find("u1"), ["part"])

    def test_lists_the_open_threads_of_the_design_and_of_comparisons_newest_first(self) -> None:
        self.add("design", 0)
        self.add("compared", 1, scope="comparison", context="SCH")
        self.add("done", 2, status="RESOLVED")
        self.add("deleted", 3, deleted_at=START)
        self.add("elsewhere", 4, project_id="other")
        with self.store._connect() as conn:
            conn.execute(
                "INSERT INTO comment_replies (id, comment_id, project_id, author, timestamp, content)"
                " VALUES ('r', 'compared', 'prj', 'Grace', %s, 'Agreed')", (START,)
            )

        listing = self.ask()
        self.assertEqual([thread["id"] for thread in listing["threads"]], ["compared", "design"])
        self.assertEqual(listing["total"], 2)
        self.assertNotIn("nextCursor", listing)
        compared, design = listing["threads"]
        # What it takes to open it again in its comparison.
        self.assertEqual(
            [compared[key] for key in ("scope", "baseCommit", "compareCommit", "comparisonDomain")],
            ["comparison", BASE, COMPARE, "PCB"],
        )
        self.assertEqual([reply["content"] for reply in compared["replies"]], ["Agreed"])
        self.assertEqual(design["scope"], "canvas")
        # A viewer may answer, but not resolve.
        self.assertEqual((design["permissions"]["canReply"], design["permissions"]["canResolve"]), (True, False))

        self.assertEqual(self.ids(status="resolved"), ["done"])
        self.assertEqual(self.ids(status="all"), ["done", "compared", "design"])
        self.assertEqual(self.ids(scope="canvas"), ["design"])
        self.assertEqual(self.ids(scope="comparison"), ["compared"])

    def test_filters_by_class_severity_and_author(self) -> None:
        self.add("a", 0, comment_class="task", severity="critical")
        self.add("b", 1, comment_class="question", severity="major", author="Bo", author_user_id="u_bo")
        self.add("c", 2, comment_class="task", severity="info", author="Ada L.")
        # Imported from a file: there is a name, but no user.
        self.add("d", 3, author="Old Name", author_user_id=None, author_kind="legacy")

        self.assertEqual(self.ids(commentClass="task"), ["c", "a"])
        self.assertEqual(self.ids(commentClass="task", severity=["critical", "major"]), ["a"])
        self.assertEqual(self.ids(severity=["critical", "major"]), ["b", "a"])
        self.assertEqual(self.ids(author=["u_bo", "Old Name"]), ["d", "b"])

        listing = self.ask(author="u_bo")
        self.assertEqual(listing["total"], 1)
        # The other authors stay, to choose from. Each has the name they used last.
        self.assertEqual(listing["authors"], [
            {"key": "u_ada", "name": "Ada L.", "count": 2},
            {"key": "u_bo", "name": "Bo", "count": 1},
            {"key": "Old Name", "name": "Old Name", "count": 1},
        ])
        self.assertEqual(self.ask(commentClass="question")["authors"], [{"key": "u_bo", "name": "Bo", "count": 1}])

    def test_a_thread_resolved_between_two_pages_does_not_hide_another(self) -> None:
        for number in range(5):
            # Two at the same moment: the id decides.
            self.add(f"c{number}", number // 2)
        first = self.ask(limit=2)
        self.assertEqual([thread["id"] for thread in first["threads"]], ["c4", "c3"])
        with self.store._connect() as conn:
            conn.execute("UPDATE comments SET status = 'RESOLVED' WHERE id = 'c4'")
        self.add("new", 9)
        second = self.ask(limit=2, cursor=first["nextCursor"])
        self.assertEqual([thread["id"] for thread in second["threads"]], ["c2", "c1"])
        self.assertEqual(second["total"], 5)
        last = self.ask(limit=2, cursor=second["nextCursor"])
        self.assertEqual([thread["id"] for thread in last["threads"]], ["c0"])
        self.assertNotIn("nextCursor", last)

    def test_refuses_a_cursor_of_another_list(self) -> None:
        for number in range(3):
            self.add(f"c{number}", number)
        cursor = self.ask(limit=1, severity=["info", "major"])["nextCursor"]
        self.assertEqual(self.ids(limit=1, severity=["major", "info"], cursor=cursor), ["c1"])
        for wrong in (cursor, "nonsense!", encode_cursor("review:prj:x", 1)):
            self.assertEqual(self.ask(400, limit=1, cursor=wrong)["code"], "invalid-cursor")

    def test_refuses_an_unknown_filter_value_and_a_project_out_of_reach(self) -> None:
        self.ask(422, severity="urgent")
        self.ask(422, status="closed")
        self.ask(404, project="hidden")


if __name__ == "__main__":
    unittest.main()
