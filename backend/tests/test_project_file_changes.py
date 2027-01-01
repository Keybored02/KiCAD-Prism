"""What changed in a project's files since a revision, and the files that were deleted."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import project_file_history, project_files
from app.core.errors import install_error_handlers
from app.core.security import AuthenticatedUser, require_viewer
from app.services.workspace_service import workspace
from support.repo import commit_all, git, init_repo, write_files

PRO = '{\n  "board": {},\n  "meta": {"version": 1},\n  "sheets": []\n}\n'


def text(name: str) -> str:
    """Enough lines for Git to know the file again under another name."""

    return "".join(f"{name} {line}\n" for line in range(20))


class ProjectFileChangesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.repo = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))) / "repo"
        self.minute = 0
        init_repo(self.repo, {"LICENSE": "x\n"})
        self.rows: dict[str, dict] = {}
        self.hidden: set[str] = set()
        for name, found in (
            ("get_project_for_role", lambda key, _role: None if key in self.hidden else self.rows.get(key)),
            ("get_project_by_id", self.rows.get),
            ("get_projects_by_repo", lambda _repo: list(self.rows.values())),
            ("get_all_projects", lambda _role: [row for key, row in self.rows.items() if key not in self.hidden]),
        ):
            self.enterContext(patch.object(workspace, name, side_effect=found))
        app = FastAPI()
        install_error_handlers(app)
        for module in (project_files, project_file_history):
            app.include_router(module.router, prefix="/api/projects")
        viewer = AuthenticatedUser(email="viewer@example.com", name="Viewer", role="viewer")
        app.dependency_overrides[require_viewer] = lambda: viewer
        self.client = TestClient(app)

    def register(self, project_id: str, directory: str) -> None:
        file = f"{project_id}.kicad_pro"
        self.rows[project_id] = {
            "id": project_id, "repo_id": "r1", "name": project_id, "description": "", "last_modified": "",
            "path": str(self.repo / directory), "parent_repo_path": str(self.repo), "relative_path": directory,
            "project_file": file, "project_file_rel": file,
        }

    def commit(
        self, files: dict[str, str] | None = None, *, move: dict[str, str] | None = None, delete: tuple[str, ...] = ()
    ) -> str:
        for old, new in (move or {}).items():
            (self.repo / new).parent.mkdir(parents=True, exist_ok=True)
            (self.repo / old).rename(self.repo / new)
        for path in delete:
            (self.repo / path).unlink()
        write_files(self.repo, files or {})
        self.minute += 1
        return commit_all(self.repo, "change", date=f"2026-01-01T00:{self.minute:02}:00Z")

    def get(self, route: str, status: int = 200, **params: str) -> dict:
        response = self.client.get(f"/api/projects/a/{route}", params=params)
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def changes(self, since: str, **params: str) -> dict[str, tuple[str, str | None]]:
        files = self.get("project-files/changes", since=since, **params)["files"]
        return {file["path"]: (file["change"], file["earlier_path"]) for file in files}

    def deleted(self, **params: str) -> list[str]:
        return self.get("project-files/deleted", **params)["files"]

    def test_says_what_each_file_did(self) -> None:
        self.register("a", "hw")
        first = self.commit({
            "hw/a.kicad_pro": PRO, "hw/edit.md": text("edit"), "hw/old.md": text("name"), "hw/gone.md": text("gone"),
            "hw/back.md": "1\n", "README.md": "1\n",
        })
        self.commit({"hw/back.md": "2\n"})
        last = self.commit(
            {"hw/edit.md": "new\n", "hw/back.md": "1\n", "hw/more.md": "more\n", "README.md": "2\n"},
            move={"hw/old.md": "hw/docs/new.md"}, delete=("hw/gone.md",),
        )
        expected = {
            "hw/docs/new.md": ("renamed", "hw/old.md"), "hw/edit.md": ("modified", None),
            "hw/gone.md": ("removed", None), "hw/more.md": ("added", None),
        }
        self.assertEqual(self.changes(first), expected)
        self.assertEqual(self.changes(first, folder=""), {**expected, "README.md": ("modified", None)})
        self.assertEqual(self.changes(last), {})
        # Another branch is as good as an earlier commit.
        self.assertEqual(self.changes(last, commit=first)["hw/gone.md"], ("added", None))
        self.get("project-files/changes", 404, since="none")

    def test_a_file_that_only_moved_with_the_project_did_not_change(self) -> None:
        self.register("a", "boards/a")
        first = self.commit({"hw/a.kicad_pro": PRO, "hw/a.md": text("a"), "hw/b.md": text("b"), "hw/c.md": text("c")})
        self.commit(move={f"hw/{name}": f"boards/a/{name}" for name in ("a.kicad_pro", "a.md", "b.md", "c.md")})
        self.commit({"boards/a/b.md": "new\n"}, move={"boards/a/c.md": "boards/a/d.md"})
        self.assertEqual(
            self.changes(first), {"boards/a/b.md": ("modified", None), "boards/a/d.md": ("renamed", "hw/c.md")}
        )

    def test_a_renamed_file_is_not_deleted(self) -> None:
        self.register("a", "hw")
        first = self.commit({f"hw/{name}": text(name) for name in ("a.kicad_pro", "one.md", "two.md", "three.md", "four.md")})
        self.commit(move={"hw/one.md": "hw/uno.md"}, delete=("hw/two.md", "hw/four.md"))
        self.commit({"hw/four.md": "again\n"}, delete=("hw/three.md",))
        self.assertEqual(self.deleted(), ["hw/three.md", "hw/two.md"])
        self.assertEqual(self.deleted(commit=first), [])

        history = self.get("file-history", path="hw/two.md")
        self.assertEqual(history["last_version"], {"commit": first, "path": "hw/two.md"})
        content = self.client.get("/api/projects/a/file-history/content", params={"path": "hw/two.md", "commit": first})
        self.assertEqual(content.text.splitlines(), text("two.md").splitlines())

    def test_a_file_deleted_before_the_project_moved_is_still_listed(self) -> None:
        self.register("a", "boards/a")
        first = self.commit({"hw/a.kicad_pro": PRO, "hw/gone.md": text("gone"), "hw/stay.md": text("stay"), "other.md": "x\n"})
        self.commit(delete=("hw/gone.md", "other.md"))
        self.commit(move={"hw/a.kicad_pro": "boards/a/a.kicad_pro", "hw/stay.md": "boards/a/stay.md"})
        self.commit({"hw/new.md": "x\n"})
        # The folder is not the project's any more.
        self.commit(delete=("hw/new.md",))
        self.assertEqual(self.deleted(), ["hw/gone.md"])
        self.assertEqual(self.deleted(folder=""), ["hw/new.md", "hw/gone.md", "other.md"])
        self.assertEqual(self.get("file-history", path="hw/gone.md")["last_version"]["commit"], first)

    def test_what_was_in_a_hidden_project_stays_hidden(self) -> None:
        self.register("a", "hw/a")
        self.register("b", "hw/b")
        self.hidden = {"b"}
        first = self.commit({
            "hw/a/a.kicad_pro": PRO, "hw/b/b.kicad_pro": PRO, "hw/b/secret.md": text("secret"), "hw/b/plan.md": text("plan"),
            "hw/shared.md": text("shared"),
        })
        self.commit(move={"hw/b/plan.md": "hw/a/plan.md"}, delete=("hw/b/secret.md", "hw/shared.md"))
        self.commit(delete=("hw/b/b.kicad_pro",))

        self.assertEqual(self.deleted(folder=""), ["hw/shared.md"])
        self.assertEqual(self.changes(first, folder=""), {"hw/a/plan.md": ("added", None), "hw/shared.md": ("removed", None)})
        self.get("file-history", path="hw/shared.md")
        self.get("file-history", 404, path="hw/b/secret.md")
        self.hidden = set()
        self.assertIn("hw/b/secret.md", self.deleted(folder=""))
        self.assertEqual(self.changes(first)["hw/a/plan.md"], ("renamed", "hw/b/plan.md"))
        self.get("file-history", path="hw/b/secret.md")

    def test_a_file_that_kicad_converted_is_not_deleted(self) -> None:
        self.register("a", "hw")
        first = self.commit({"hw/a.pro": "x\n", "hw/a.sch": "EESchema\n", "hw/old.sch": "EESchema old\n", "hw/lib.md": "x\n"})
        self.commit({"hw/a.kicad_pro": PRO, "hw/a.kicad_sch": "(kicad_sch)\n"})
        self.commit(delete=("hw/a.pro", "hw/a.sch", "hw/old.sch"))
        self.assertEqual(self.deleted(), ["hw/old.sch"])
        self.assertEqual(self.changes(first), {
            "hw/a.kicad_pro": ("renamed", "hw/a.pro"), "hw/a.kicad_sch": ("renamed", "hw/a.sch"), "hw/old.sch": ("removed", None),
        })

    def test_a_file_deleted_on_a_branch(self) -> None:
        self.register("a", "")
        self.commit({"a.kicad_pro": PRO, "x.md": text("x"), "y.md": text("y")})
        git(self.repo, "checkout", "-q", "-b", "side")
        self.commit(delete=("x.md",))
        git(self.repo, "checkout", "-q", "main")
        self.assertEqual(self.deleted(), [])
        self.commit({"z.md": "z\n"})
        git(self.repo, "merge", "-q", "--no-edit", "side")
        self.assertEqual(self.deleted(), ["x.md"])


if __name__ == "__main__":
    unittest.main()
