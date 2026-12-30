"""The search of a project finds files, commits and comments, and nothing the caller cannot see."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.api import project_search as api
from app.core.errors import install_error_handlers
from app.core.security import AuthenticatedUser, require_viewer
from app.services import project_files, project_revision, project_search
from app.services.project_history_scope import ProjectHistory
from support.repo import commit_all, git, init_repo, write_files

VIEWER = AuthenticatedUser(email="viewer@example.com", name="Viewer", role="viewer")
THREAD = {
    "id": "c1", "author": "Ada", "timestamp": "2026-01-01T00:00:00Z", "content": "Is it hot?", "status": "OPEN",
    "context": "PCB", "scope": "canvas", "location": {"x": 1}, "replies": [],
}


class ProjectSearchTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = (Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))) / "repo").resolve()
        self.minute = 0
        init_repo(self.repo, {"README": "x\n"})
        self.commit("Start the board", {
            "hw/main.kicad_pro": "{}\n", "hw/main.kicad_sch": "sheet\n", "hw/docs/power notes.md": "notes\n",
            "hw/power.kicad_sch": "power\n", "hw/supply/main.txt": "text\n",
        })
        #: The paths that belong to a project the viewer cannot see.
        self.hidden = ()
        self.threads = []
        location = project_revision.ProjectLocation(self.repo, "hw", "main.kicad_pro")
        find = self.enterContext(patch.object(api, "get_project_for_role_or_404"))
        find.side_effect = lambda project_id, _role: SimpleNamespace(id=project_id, path=str(self.repo / "hw"))
        self.find = find
        review = SimpleNamespace(get_review_threads=self.review_threads)
        workspace = SimpleNamespace(get_project_by_id=lambda _id: {}, get_projects_by_repo=lambda _repo: [])
        for target, name, value in (
            (project_search, "comments_store", review),
            (project_search.project_outputs, "project_location", lambda _project: location),
            (project_search.project_outputs, "history_context",
             lambda _project: (str(self.repo), ProjectHistory("hw", "main.kicad_pro"))),
            (project_files, "workspace", workspace),
            (project_files, "hidden_from", lambda _project, _role: lambda path: path.startswith(self.hidden)),
            (project_files.project_schematics, "outside_design", lambda *_args: set()),
        ):
            self.enterContext(patch.object(target, name, value))
        app = FastAPI()
        install_error_handlers(app)
        app.include_router(api.router, prefix="/api/projects")
        app.dependency_overrides[require_viewer] = lambda: VIEWER
        self.client = TestClient(app)

    def review_threads(self, project_id: str, _path: str, filters, *, limit: int):
        self.threads.append((project_id, filters.status, filters.words, limit))
        return {"threads": [THREAD]}, None

    def commit(self, message: str, files: dict[str, str] | None = None, *, move: dict[str, str] | None = None) -> str:
        for old, new in (move or {}).items():
            (self.repo / new).parent.mkdir(parents=True, exist_ok=True)
            (self.repo / old).rename(self.repo / new)
        write_files(self.repo, files or {})
        self.minute += 1
        return commit_all(self.repo, message, date=f"2026-01-01T00:{self.minute:02}:00Z")

    def search(self, q: str, expect: int = 200, **params) -> dict:
        response = self.client.get("/api/projects/prj/search", params={"q": q, **params})
        self.assertEqual(response.status_code, expect, response.text)
        return response.json()

    def files(self, q: str, **params) -> list[tuple[str, str | None]]:
        return [(file["path"], file["earlier_name"]) for file in self.search(q, **params)["files"]]

    def test_the_file_with_the_name_comes_first(self) -> None:
        self.assertEqual(self.files("MAIN"), [
            ("main.kicad_pro", None), ("main.kicad_sch", None), ("supply/main.txt", None),
        ])
        self.assertEqual(self.files("power"), [("power.kicad_sch", None), ("docs/power notes.md", None)])
        self.assertEqual(self.files("notes docs"), [("docs/power notes.md", None)])
        self.assertEqual(self.files("main", limit=1), [("main.kicad_pro", None)])
        found = self.search("main")
        self.assertEqual((found["folder"], found["project_file"]), ("hw", "hw/main.kicad_pro"))

    def test_a_file_is_found_by_the_name_it_had(self) -> None:
        self.commit("Rename", move={"hw/power.kicad_sch": "hw/sheets/regulators.kicad_sch"})
        self.assertEqual(self.files("power.kicad"), [("sheets/regulators.kicad_sch", "power.kicad_sch")])
        self.assertEqual(self.files("power.kicad", commit="HEAD~1"), [("power.kicad_sch", None)])

    def test_a_name_from_outside_the_project_does_not_tell_the_folder(self) -> None:
        self.commit("Beside", {"secret/buck.md": "buck converter\n", "hw/nested/boost.md": "boost converter\n"})
        self.commit("Move", move={"secret/buck.md": "hw/a.md", "hw/nested/boost.md": "hw/b.md"})
        self.assertEqual(self.files("nested"), [("b.md", "nested/boost.md")])
        self.hidden = ("hw/nested/",)
        self.assertEqual(self.files("secret"), [])
        self.assertEqual(self.files("nested"), [])
        self.assertEqual(self.files("buck") + self.files("boost"), [("a.md", "buck.md"), ("b.md", "boost.md")])

    def test_a_file_that_the_listing_leaves_out_is_not_found(self) -> None:
        self.hidden = ("hw/supply/",)
        self.assertEqual(self.files("main.txt"), [])

    def test_commits_by_message_author_and_hash(self) -> None:
        fix = self.commit("Fix the ripple\n\nMore output capacitance.", {"hw/main.kicad_sch": "b\n"})
        other = self.commit("Fix the README", {"README": "y\n"})

        def commits(q: str, **params) -> list[str]:
            return [commit["hash"] for commit in self.search(q, **params)["commits"]]

        self.assertEqual(commits("fix"), [fix])
        self.assertEqual(commits("CAPACITANCE ripple"), [fix])
        self.assertEqual(commits(fix[:9]), [fix])
        self.assertEqual(commits(other[:9]), [])
        author = git(self.repo, "log", "-1", "--format=%an")
        self.assertEqual(len(commits(author)), 2)
        self.assertEqual(commits("ripple", ref="HEAD~2"), [])
        self.assertEqual(self.search("ripple")["commits"][0]["message"], "Fix the ripple")

    def test_a_commit_from_before_the_project_was_renamed(self) -> None:
        start = git(self.repo, "rev-parse", "HEAD")
        self.commit("Rename", move={"hw/main.kicad_pro": "hw/new.kicad_pro"})
        renamed = ProjectHistory("hw", "new.kicad_pro")
        with patch.object(project_search.project_outputs, "history_context", lambda _project: (str(self.repo), renamed)):
            commit = self.search("start the")["commits"][0]
        self.assertEqual((commit["hash"], commit["earlier_project_file"]), (start, "hw/main.kicad_pro"))

    def test_comments_come_from_the_review_open_or_resolved(self) -> None:
        comment = self.search("Hot  hot it", limit=3)["comments"][0]
        self.assertEqual(self.threads, [("prj", "all", ("hot", "it"), 3)])
        self.assertEqual((comment["id"], comment["content"]), ("c1", "Is it hot?"))
        self.assertNotIn("replies", comment)

    def test_a_search_needs_two_characters_and_a_project_the_caller_sees(self) -> None:
        self.search(" a ", expect=422)
        self.search("a" * 201, expect=422)
        self.search("main", commit="nope", expect=404)
        self.find.side_effect = HTTPException(404, "Project not found")
        self.search("main", expect=404)


if __name__ == "__main__":
    unittest.main()
