"""The other projects of a repository, as the menu beside the project name lists them."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi import FastAPI

from app.api import monorepos
from support.asgi import request
from support.repo import commit_all, init_repo, write_files


class Siblings(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.first = init_repo(self.root, {"boards/main/m.kicad_pro": "{}", "twin/a.kicad_pro": "{}"})
        write_files(self.root, {"boards/main/psu/p.kicad_pro": "{}", "twin/b.kicad_pro": "{}"})
        self.second = commit_all(self.root, "More boards")
        self.rows = [
            self.row("main", "boards/main", display_name="Mainboard"),
            self.row("psu", "boards/main/psu"),
            self.row("a", "twin", project_file_rel="a.kicad_pro"),
            self.row("b", "twin", project_file_rel="b.kicad_pro"),
            self.row("root", "."),
        ]
        self.hidden = [self.row("secret", "secret")]
        workspace = mock.Mock()
        workspace.get_all_projects.side_effect = lambda role=None: (
            self.rows + [self.row("elsewhere", "x", repo_id="r2")] + ([] if role == "viewer" else self.hidden))
        self.enterContext(mock.patch.object(monorepos, "workspace", workspace))
        self.app = FastAPI()
        self.app.include_router(monorepos.router, prefix="/api/projects")

    def row(self, name: str, folder: str, repo_id: str = "r1", **fields) -> dict:
        return {"id": name, "name": name, "repo_id": repo_id, "relative_path": folder,
                "parent_repo_path": str(self.root), **fields}

    def boards(self, query: str = "", user: str = "viewer") -> list[dict]:
        answer = request(self.app, "GET", f"/api/projects/main/siblings{query}", user=user)
        self.assertEqual(answer.status, 200, answer.text)
        return answer.json["boards"]

    def test_lists_the_visible_projects_of_this_repository(self) -> None:
        boards = self.boards()
        self.assertEqual([(b["name"], b["folder"]) for b in boards], [
            ("a", "twin"), ("b", "twin"), ("Mainboard", "boards/main"), ("psu", "boards/main/psu"), ("root", "")])
        self.assertTrue(all(b["at_commit"] for b in boards))
        self.assertIn("secret", [b["name"] for b in self.boards(user="admin")])

    def test_tells_which_boards_a_commit_holds(self) -> None:
        def missing(commit: str) -> list[str]:
            return [b["id"] for b in self.boards(f"?commit={commit}") if not b["at_commit"]]

        self.assertEqual(missing(self.first), ["b", "psu"])
        self.assertEqual(missing(self.second), [])

    def test_an_unknown_commit_still_lists_the_boards(self) -> None:
        self.assertEqual({b["at_commit"] for b in self.boards("?commit=nope")}, {False})

    def test_a_project_hidden_from_the_caller_is_not_found(self) -> None:
        for project in ("secret", "nope"):
            with self.subTest(project):
                self.assertEqual(
                    request(self.app, "GET", f"/api/projects/{project}/siblings", user="viewer").status, 404)


if __name__ == "__main__":
    unittest.main()
