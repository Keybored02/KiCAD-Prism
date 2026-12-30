"""The review list: threads from the design and from comparisons, filtered and paged."""

from __future__ import annotations

import io
import sys
import tempfile
import unittest
import zipfile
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
from app.services import comment_attachments  # noqa: E402
from app.services.comments_store_review import ReviewFilters  # noqa: E402
from support.postgres import (  # noqa: E402
    comments_store_on,
    requires_scratch_postgres,
    scratch_schema,
    tracker_tables,
)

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
        self.project = SimpleNamespace(id="prj", path=folder.name, name="board", display_name="Board / One")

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

    def link(self, comment_id: str, link_state: str = "linked", ops: tuple[str, ...] = (), **values) -> None:
        """An issue for a comment, with its sync operations from the oldest to the newest."""
        row = {
            "id": f"tt_{comment_id}", "comment_id": comment_id, "project_tracker_id": "pt", "destination_generation": 1,
            "connector_id": "cn", "remote_container_id": "1", "external_id": f"x_{comment_id}", "external_number": "12",
            "link_state": link_state,
        } | values
        with self.store._connect() as conn:
            conn.execute("UPDATE comments SET anchor_state = 'pinned', anchor_commit = %s WHERE id = %s", (BASE, comment_id))
            conn.execute(
                f"INSERT INTO tracked_threads ({', '.join(row)}) VALUES ({', '.join(['%s'] * len(row))})",
                tuple(row.values()),
            )
            for number, state in enumerate(ops):
                conn.execute(
                    "INSERT INTO sync_ops (id, tracked_thread_id, op, state, created_at, next_attempt_at,"
                    " destination_generation) VALUES (%s, %s, 'set_state', %s, %s, %s, 1)",
                    (f"op_{comment_id}_{number}", row["id"], state, START + timedelta(minutes=number), START),
                )

    def test_filters_by_the_issue_a_thread_has(self) -> None:
        self.add("plain", 0)
        self.assertFalse(self.ask()["issues"])
        self.add("synced", 1)
        self.link("synced", ops=("confirmed",))
        self.add("unlinked", 2)
        self.link("unlinked", unlinked_at=START)
        self.add("failed", 3)
        self.link("failed", ops=("confirmed", "failed"))
        self.add("retrying", 4)
        self.link("retrying", ops=("failed", "pending"))
        self.add("unsure", 5)
        self.link("unsure", ops=("quarantine", "pending"))
        self.add("gone", 6)
        self.link("gone", link_state="deleted")

        self.assertTrue(self.ask()["issues"])
        self.assertEqual(self.ids(issue="none"), ["unlinked", "plain"])
        self.assertEqual(self.ids(issue="linked"), ["gone", "unsure", "retrying", "failed", "synced"])
        self.assertEqual(self.ids(issue="failed"), ["gone", "unsure", "failed"])
        # The filter and the state each row shows agree.
        shown = {thread["id"]: thread["tracker"] for thread in self.ask(issue="linked")["threads"]}
        self.assertEqual(
            {key: (tracker["linkState"], tracker["syncState"]) for key, tracker in shown.items()},
            {
                "gone": ("deleted", "confirmed"), "unsure": ("linked", "quarantine"),
                "retrying": ("linked", "pending"), "failed": ("linked", "failed"), "synced": ("linked", "confirmed"),
            },
        )
        cursor = self.ask(limit=1, issue="linked")["nextCursor"]
        self.assertEqual(self.ask(400, limit=1, issue="none", cursor=cursor)["code"], "invalid-cursor")

    def report(self, **params) -> zipfile.ZipFile:
        response = self.client.get("/api/projects/prj/review-threads/report", params=params)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["content-type"], "application/zip")
        self.assertRegex(
            response.headers["content-disposition"], r'^attachment; filename="Board-One-review-\d{4}-\d\d-\d\d\.zip"$')
        self.assertEqual(int(response.headers["content-length"]), len(response.content))
        return zipfile.ZipFile(io.BytesIO(response.content))

    def test_downloads_the_filtered_list_from_the_design_and_from_comparisons(self) -> None:
        folder = Path(self.project.path) / "blobs"
        patcher = patch.object(comment_attachments, "attachment_root", lambda: folder)
        patcher.start()
        self.addCleanup(patcher.stop)
        digest, image = "ab" * 32, "c" * 32
        comment_attachments.blob_path(digest).parent.mkdir(parents=True)
        comment_attachments.blob_path(digest).write_bytes(b"picture")
        self.add("design", 0, element_ref="U1", severity="major", content=f"See ![pad](attachment:{image})", content_format="md")
        self.add("compared", 1, scope="comparison", severity="major", content="Why?")
        self.add("small", 2, severity="minor")
        self.add("done", 3, status="RESOLVED", severity="major")
        with self.store._connect() as conn:
            conn.execute(
                "INSERT INTO comment_replies (id, comment_id, project_id, author, timestamp, content)"
                " VALUES ('r', 'compared', 'prj', 'Bo', %s, 'Agreed')", (START,)
            )
            conn.execute(
                "INSERT INTO comment_attachments (id, project_id, comment_id, sha256, filename, media_type, size_bytes, state)"
                " VALUES (%s, 'prj', 'design', %s, 'pad.png', 'image/png', 7, 'linked')", (image, digest),
            )

        report = self.report(severity="major")
        self.assertEqual(sorted(report.namelist()), [f"attachments/{digest}.png", "discussion.md"])
        self.assertEqual(report.read(f"attachments/{digest}.png"), b"picture")
        text = report.read("discussion.md").decode("utf-8")
        self.assertTrue(text.startswith("# Board / One: open review threads\n\n2 threads. Only those severity major.\n"), text)
        self.assertLess(text.index("`compared`"), text.index("`design`"))
        compared, design = text.split("`design`")
        self.assertIn(f"- **Comparison:** {BASE[:10]} → {COMPARE[:10]}", compared)
        self.assertIn("Agreed", compared)
        # It is about the whole comparison, so it has no place.
        self.assertNotIn("**Where:**", compared)
        self.assertIn("- **Where:** U1", design)
        self.assertNotIn("**Comparison:**", design)
        self.assertIn(f"![pad](attachments/{digest}.png)", design)

        everything = self.report(status="all").read("discussion.md").decode("utf-8")
        self.assertTrue(everything.startswith("# Board / One: review threads\n\n4 threads.\n"), everything)
        self.assertEqual(self.report(status="open", commentClass="task").namelist(), ["discussion.md"])

    def test_the_report_follows_the_access_to_the_project_and_checks_its_filters(self) -> None:
        self.assertEqual(self.client.get("/api/projects/other/review-threads/report").status_code, 404)
        self.assertEqual(self.client.get("/api/projects/prj/review-threads/report", params={"severity": "huge"}).status_code, 422)

    def test_a_project_with_a_destination_publishes_issues(self) -> None:
        with self.store._connect() as conn:
            tracker_tables(conn)
            conn.execute(
                "INSERT INTO tracker_connectors (id, provider, instance_kind, display_name)"
                " VALUES ('cn', 'github', 'github.com', 'GitHub')"
            )
            conn.execute(
                "INSERT INTO project_trackers (id, project_id, connector_id, container_kind, container_path,"
                " remote_container_id) VALUES ('pt', 'prj', 'cn', 'repo', 'team/board', '1')"
            )
        self.store.workspace_schema = self.store.schema
        self.assertEqual((self.ask()["threads"], self.ask()["issues"]), ([], True))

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
